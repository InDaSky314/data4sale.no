# Changelog

`nodata4sale` uses [Semantic Versioning](https://semver.org/).

- **`0.x` (Open Beta):** Each minor version is named after a beer brewing stage: `Grain`, `Mash`, `Wort`, `Ferment`, `Condition`, then `Filter`, `Carbonate`, `Keg` and `Tap` on the way to 1.0 (see the roadmap in `docs/ARCHITECTURE.md`).
- **`1.0+` (Stable):** Named alphabetically after beer styles, starting with **`v1.0.0 "Altbier"`**. Each major version takes the next name; minor and patch releases keep it, so `v1.3.2` is still Altbier:

| | Name | Style |
|---|---|---|
| A | Altbier | German copper-colored ale |
| B | Bock | Strong, malty German lager |
| C | Cask | Unfiltered, naturally conditioned ale |
| D | Doppelbock | Extra-rich, heavy German lager |
| E | Eisbock | Freeze-concentrated strong German lager |
| F | Framboise | Raspberry-fermented Belgian lambic |
| G | Gose | Tart, salted German wheat beer |
| H | Hefeweizen | Unfiltered German wheat beer |
| I | Imperial | High-strength variant, such as Imperial Stout or IPA |
| J | Jopenbier | Historic strong dark beer from Gdańsk |
| K | Kölsch | Crisp, pale German hybrid beer |
| L | Lambic | Wild-fermented Belgian sour beer |
| M | Märzen | Toasty German Oktoberfest lager |
| N | NEIPA | New England IPA: juicy, hazy, hop-forward ale |
| O | Oktoberfest | Traditional amber German festival lager |
| P | Pilsner | Crisp, golden, hop-forward lager |
| Q | Quadrupel | Dark, high-strength Trappist ale |
| R | Rauchbier | German smoked-malt beer |
| S | Saison | Dry, peppery Belgian farmhouse ale |
| T | Tripel | Strong, golden, spicy Belgian ale |
| U | Urtyp | Traditional "original type" German or Czech lager |
| V | Vienna | Smooth, reddish-amber lager |
| W | Witbier | Spiced Belgian wheat beer |
| X | XPA | Extra Pale Ale |
| Y | Yule | Traditional spiced winter holiday ale |
| Z | Zwickelbier | Unfiltered, unpasteurized German cellar lager |

Which number to bump:

- **Major** (`1.0.0` → `2.0.0`, after 1.0 only): a big change. It gets the next beer style.
- **Minor** (`0.5.0` → `0.6.0`): a real step forward, such as a new feature or a change in how the service works. Before 1.0 it gets the next brewing stage; after 1.0 it keeps the current name.
- **Patch** (`0.5.0` → `0.5.1`): small changes and fixes, such as wording, styling or a bug fix. It always keeps the current name.
- Not every commit needs a release. Bump when a set of changes is deployed, and list them under the new version.

To release, update the version in `web/package.json`, `daemon/Cargo.toml` and the taskbar of every page, add an entry below, then tag it (`git tag -a v0.5.3 -m 'v0.5.3 "Condition"'`):

```bash
sed -i 's/v0.5.3 Condition/v0.5.4 Condition/' web/public/*.html
```

---

## v0.5.3 — "Condition" (2026-12-09)
- Security audit. The firewall now stops VPN clients reaching private and reserved addresses (the server's own network, link-local and cloud metadata, carrier NAT, multicast).
- At most 5 open Lightning invoices and 5 open Monero payments per account, so unpaid ones can't fill the database (`429 too_many_invoices` / `too_many_payments`).
- API test suite for the Worker (`npm test` in `web/`), using Node's built-in test runner: accounts, vouchers, devices, preshared keys, tokens, votes, deletion and the body limit.
- Cleanup: unused pixel flags removed, daemon code formatted, `nd4sd` sends its real version, docs brought up to date.

## v0.5.2 — "Condition" (2026-12-09)
- Every link to another site (GitHub, NASA, flag-icons, authorities, ipleak.net) opens in a new tab, so you never lose your place on our pages. Links within the site still open in the same tab.
- The new-tab rule is written down in `docs/ARCHITECTURE.md`.

## v0.5.1 — "Condition" (2026-12-09)
- Account page marks devices without a post-quantum preshared key and offers an Upgrade button that swaps the device for a new config. `GET /v1/account` now returns `has_preshared_key` for each device.
- Versioning rules for minor and patch releases written down in this changelog.

## v0.5.0 — "Condition" (2026-12-09)
- Post-quantum protection, phase 1: every new device gets a random WireGuard preshared key, stored encrypted (AES-GCM) and returned once by `POST /v1/devices`. Browser configs include it, and `nd4sd` sets it through stdin. Devices added before this keep working without one until they're added again.
- Live WebGL globe on `/locations` from NASA imagery (Blue Marble, Black Marble 2016, SVS clouds): real-time day and night from an exact sun position, drifting clouds, and fog that clears around live and unlocked cities. Starts on Oslo and flies to the city you pick.
- Real flags from `flag-icons` on the locations page; pixel flags stay on the home page, with a redrawn Moldova.
- New `/credits` page, linked in every footer and under the globe.
- Legal pages rewritten for the beta: named operator, Estonian data protection authority, only live payment methods, clear refund rules, sanctions line, US-citizen disclosure. Footer is just `nodata4sale.com`.
- Removed the unused waitlist (site, API, OpenAPI spec and database table).
- Smaller things: theme menu inside the taskbar tray, smooth scrolling, steady vote bars, no favicon until the new logo, store links open in a new tab, F-Droid removed.

## v0.4.0 — "Ferment" (2026-12-07)
- Multi-page Open Beta website (`/`, `/setup`, `/pricing`, `/locations`, `/account`, `/privacy`, `/terms`, `/cookies`, `/legal`).
- Interactive NASA Black Marble (dark) & Blue Marble (light) Europe satellite map with location voting (`Chișinău`, `Zürich`, `Reykjavík`).
- System/dark/light theme switcher and self-hosted official WireGuard & OS SVG icons.
- Security hardening: disabled `workers.dev` and preview URLs, 8 KB request body cap, relay/admin rate limits, atomic SQL voucher crediting, strict API security headers, `nf_conntrack_max = 65536`, and 2000-connection per-client fair-share cap in `nftables`.
- Renamed daemon to `nd4sd` and repository to `InDaSky314/nodata4sale`.

## v0.3.0 — "Wort" (2026-12-07)
- Production launch on `nodata4sale.com` (web/API) and `no-osl-01.nodata4sale.net` (Oslo WireGuard relay) with full IPv4/IPv6 FCrDNS.
- In-browser WebCrypto X25519 key generation and self-hosted QR encoder (versions 1–20) with strict CSP.
- Anonymous 16-character prepaid vouchers (`POST /v1/vouchers/redeem`, `POST /admin/v1/vouchers`).
- Bitcoin Lightning top-ups (`Coinos` + self-hosted `phoenixd` Workers VPC fallback) with atomic D1 crediting and 5-minute background sweep cron.
- Agent-friendly `/openapi.json` and `/llms.txt`.

## v0.2.0 — "Mash" (2026-12-07)
- Rust WireGuard peer-sync daemon (`d4sd`, later `nd4sd`) with static `x86_64-unknown-linux-musl` builds, outbound HTTPS pull (`ureq` + `rustls`), 180s idle endpoint wipe, and sandboxed `CAP_NET_ADMIN`-only systemd unit.
- Strict peer-list validation (rejecting invalid keys or out-of-range `allowed-ips`) and address-change detection.

## v0.1.0 — "Grain" (2026-12-06)
- Initial Oslo VPS (`no-osl-01`) infrastructure: WireGuard (`wg0`, IPv4 + IPv6), default-drop `nftables` (zero `log` rules), in-tunnel Unbound DNS, and RAM-only `journald`.
- Cloudflare Worker + D1 anonymous 16-digit account and device API (`observability.enabled = false`).
