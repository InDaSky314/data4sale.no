# nodata4sale.com

Is your data for sale? **.NO**

An open-source WireGuard VPN in Oslo, Norway. No email, no name: just an account number. No logs of what you do.

Status: proof of concept. Not open to users yet.

## Repository

- `infra/` Server configuration for `no-osl-01`: SSH, firewall, kernel settings, WireGuard, DNS and RAM-only logging.
- `daemon/` nd4sd, the Rust daemon that keeps the server's WireGuard peers in step with the account API.
- `web/` Website and account API: a Cloudflare Worker with a D1 database.
- `docs/` Architecture plan, privacy page draft and friction log.
- `assets/` Logos and icons.

## License

[Beer-ware (Revision 42)](LICENSE).
