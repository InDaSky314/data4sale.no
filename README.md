# nodata4sale.com

Your data is **not for sale.**

An open-source WireGuard VPN in Oslo, Norway. No email, no name: just an account number. No logs of what you do.

Status: proof of concept, run by one person based in Estonia. Currently in beta. See the [legal notice](https://nodata4sale.com/legal). Bug bounties available, maybe a drink or snack if you're close to me or a voucher if not.

## Repository

- `infra/` Server configuration for `no-osl-01`: SSH, firewall, kernel settings, WireGuard, DNS and RAM-only logging.
- `daemon/` nd4sd, the Rust daemon that keeps the server's WireGuard peers in step with the account API.
- `web/` Website and account API: a Cloudflare Worker with a D1 database.
- `docs/` Architecture notes.
- `assets/` Logo (coming soon).

## Credits

- Globe imagery on the locations page: NASA Earth Observatory ([Blue Marble Next Generation](https://visibleearth.nasa.gov/images/73909/december-blue-marble-next-generation-w-topography-and-bathymetry), [Black Marble 2016](https://visibleearth.nasa.gov/images/144898/earth-at-night-black-marble-2016-color-maps)) and the NASA Scientific Visualization Studio ([clouds](https://svs.gsfc.nasa.gov/3615/)).
- Country flags: [flag-icons](https://github.com/lipis/flag-icons) by Panayiotis Lipiridis, MIT license (copy in `web/public/flags/LICENSE`).

## License

[Beer-ware (Revision 42)](LICENSE).
