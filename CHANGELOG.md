# Changelog

`nodata4sale` uses [Semantic Versioning](https://semver.org/).

- **`0.x` (Open Beta):** Named after beer brewing stages (`Grain`, `Mash`, `Wort`, `Ferment`, `Condition`).
- **`1.0+` (Stable):** Named alphabetically after beer styles, starting with **`v1.0.0 "Altbier"`** (`Baltic Porter`, `Czech Pils`, `Doppelbock`, …).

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
