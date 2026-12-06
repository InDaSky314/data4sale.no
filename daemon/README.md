# daemon

d4sd keeps `wg0`'s peers in step with the account API. Every 60 seconds it fetches the active peers, adds new ones, removes expired ones, and resets any peer idle for 3 minutes so WireGuard forgets its IP. It logs counts only, never keys or IPs.

## Build and test

```bash
cargo test
```

```bash
cargo zigbuild --release --target x86_64-unknown-linux-musl
```

The binary is `target/x86_64-unknown-linux-musl/release/d4sd`. Copy it to `/usr/local/bin/d4sd` on the server; the systemd unit is in `infra/etc/systemd/system/d4sd.service`.

## Settings

Set in `/etc/d4sd/d4sd.env`:

| Variable | Default | What it does |
|---|---|---|
| `D4S_API_URL` | not set | `https://…/relay/v1/peers`. When set, peers come from the API |
| `D4S_PEERS_FILE` | `/run/d4sd/peers.json` | Peer list to use when `D4S_API_URL` isn't set |
| `D4S_RELAY_TOKEN_FILE` | not set | File holding this server's relay token |
| `D4S_WG_IFACE` | `wg0` | WireGuard interface |
| `D4S_POLL_SECS` | `60` | Seconds between syncs |

`d4sd --once` runs a single sync and exits.
