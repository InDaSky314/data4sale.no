# infra

Server configuration for `no-osl-01`. Everything under `etc/` mirrors its path on the server, so `etc/nftables.conf` is `/etc/nftables.conf`. Edit files here, never directly on the server.

| File | What it does |
|---|---|
| `etc/ssh/sshd_config.d/00-hardening.conf` | Key-only SSH, no root login, only `indasky314` allowed |
| `etc/nftables.conf` | Firewall: drop by default; allow SSH (rate-limited), WireGuard and ping; NAT and abuse limits for VPN clients, who can't reach private or reserved addresses |
| `etc/sysctl.d/99-data4sale.conf` | Forwarding for WireGuard, network and kernel hardening, BBR |
| `etc/modules-load.d/data4sale.conf` | Loads conntrack and BBR at boot so the kernel settings apply |
| `etc/systemd/journald.conf.d/10-data4sale.conf` | Logs kept in RAM only, max 32 MB and 1 day |
| `etc/systemd/network/50-wg0.netdev` | WireGuard interface `wg0` on UDP 51820. No peers: nd4sd adds them at runtime |
| `etc/systemd/network/50-wg0.network` | `wg0` addresses `10.64.0.1/16` and `fd64:da7a::1/64` |
| `etc/unbound/unbound.conf.d/data4sale.conf` | DNS for VPN clients, inside the tunnel only, no query logging |
| `etc/systemd/system/nd4sd.service` | Runs nd4sd as a sandboxed throwaway user (see `daemon/`) |

## First-time setup (new server)

After the base Debian install, copy the files (see below), then:

```bash
sudo apt-get install -y wireguard-tools
sudo systemctl mask unbound-resolvconf.service
sudo cp -r /tmp/nd4s-etc/. /etc/ && rm -rf /tmp/nd4s-etc
sudo sh -c 'umask 077; [ -f /etc/systemd/network/wg0.key ] || wg genkey > /etc/systemd/network/wg0.key'
sudo chgrp systemd-network /etc/systemd/network/wg0.key && sudo chmod 640 /etc/systemd/network/wg0.key
sudo apt-get install -y unbound
sudo networkctl reload
```

`unbound-resolvconf` is masked because it would point the server's own DNS at unbound. unbound is installed after the configs are copied, so it starts with our settings.

Then install nd4sd: copy the binary to `/usr/local/bin/nd4sd` (see `daemon/README.md`), put the settings in `/etc/nd4sd/nd4sd.env` and this server's relay token in `/etc/nd4sd/relay.token` (folder mode 700, token mode 600, both owned by root), and run `sudo systemctl enable --now nftables nd4sd`.

The server's WireGuard private key is `/etc/systemd/network/wg0.key`. Back it up offline: every client config pins the matching public key. When rebuilding, restore it instead of generating a new one.

## Applying changes

Copy to the server's `/tmp`, which is in RAM, so nothing is left behind:

```bash
scp -r infra/etc no-osl-01:/tmp/nd4s-etc
```

On the server:

```bash
sudo cp -r /tmp/nd4s-etc/. /etc/ && rm -rf /tmp/nd4s-etc
```

Then reload whatever changed:

| Changed | Command |
|---|---|
| SSH | `sudo sshd -t && sudo systemctl reload ssh` |
| Firewall | `sudo nft -c -f /etc/nftables.conf && sudo systemd-run --unit=fw-rollback --on-active=180 nft flush ruleset && sudo systemctl restart nftables` |
| Kernel settings | `sudo systemctl restart systemd-modules-load systemd-sysctl` |
| Logging | `sudo systemctl restart systemd-journald` |
| WireGuard interface | `sudo networkctl reload` (this drops peers added at runtime) |
| DNS | `sudo unbound-checkconf && sudo systemctl restart unbound` |

For firewall changes, keep a second SSH session open. If a new session still connects, keep the rules with `sudo systemctl stop fw-rollback.timer`; otherwise they switch off by themselves after 3 minutes.
