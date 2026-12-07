# Changelog

`nodata4sale` uses [Semantic Versioning](https://semver.org/).

- **`0.x` (Open Beta):** Named after beer brewing stages (`Grain`, `Mash`, `Wort`, `Ferment`, `Condition`).
- **`1.0+` (Stable):** Named alphabetically after beer styles, starting with **`v1.0.0 "Altbier"`**. Each release takes the next name:

| | Name | Style |
|---|---|---|
| A | Altbier | German copper-colored ale |
| B | Bock | Strong, malty German lager |
| C | Cask | Unfiltered, naturally conditioned ale (or Chicha, a traditional fermented maize beer) |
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

To release, update the version in `web/package.json`, `daemon/Cargo.toml` and the taskbar of every page:

```bash
sed -i 's/v0.4.0 Ferment/v0.5.0 Condition/' web/public/*.html
```

---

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
