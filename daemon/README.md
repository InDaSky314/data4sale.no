# daemon

nd4sd keeps `wg0`'s peers in step with the account API. Every 60 seconds it fetches the active peers, adds new ones, removes expired ones, and resets any peer idle for 3 minutes so WireGuard forgets its IP. It logs counts only, never keys or IPs.

## Build and test

```bash
cargo test
```

```bash
cargo zigbuild --release --target x86_64-unknown-linux-musl
```

The binary is `target/x86_64-unknown-linux-musl/release/nd4sd`. Copy it to `/usr/local/bin/nd4sd` on the server; the systemd unit is in `infra/etc/systemd/system/nd4sd.service`.

## Settings

Set in `/etc/nd4sd/nd4sd.env`:

| Variable | Default | What it does |
|---|---|---|
| `ND4S_API_URL` | not set | `https://…/relay/v1/peers`. When set, peers come from the API |
| `ND4S_PEERS_FILE` | `/run/nd4sd/peers.json` | Peer list to use when `ND4S_API_URL` isn't set |
| `ND4S_RELAY_TOKEN_FILE` | not set | File holding this server's relay token |
| `ND4S_WG_IFACE` | `wg0` | WireGuard interface |
| `ND4S_POLL_SECS` | `60` | Seconds between syncs |

`nd4sd --once` runs a single sync and exits.
