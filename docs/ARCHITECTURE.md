# Architecture

Status: proof of concept in beta, live at nodata4sale.com. Open questions are at the end.

## Principles

1. **The VPN server stores nothing about users that it doesn't need right now.** It holds the list of active public keys and their preshared keys, and the live WireGuard state, nothing else.
2. **The VPN server has no public API.** Its only open ports are WireGuard and SSH. It fetches what it needs; nothing pushes to it.
3. **Private keys never touch our servers.** Users' keys are generated on their own device.
4. **The repo is the server.** Every file we put on the server is in `infra/`. Nothing is configured by hand.
5. **Small and boring.** Kernel WireGuard, nftables, systemd and one small Rust daemon. No containers, no control panels.

## Overview

```
 User device                    Cloudflare (web/)                     no-osl-01 (Oslo)
 ───────────                    ─────────────────                     ────────────────
 WireGuard app ──── UDP 51820 ─────────────────────────────────────▶  wg0 ──▶ nftables NAT ──▶ internet
                                                                        │
 Browser: website                                                       ├─ unbound (DNS for clients)
   - generates keypair locally   Account API (Worker + database)        │
   - registers public key  ────▶  account number → keys, paid-until     └─ nd4sd (Rust daemon)
   - builds .conf / QR locally          ▲                                      │
                                        └───── nd4sd fetches active keys ──────┘
 Agents and scripts ──────────────────▶ Account API                          (outbound HTTPS only)
```

## Components on the VPN server

| Component | What it does | Configured by |
|---|---|---|
| **wg0** | Kernel WireGuard on UDP 51820. Server address `10.64.0.1/16` and `fd64:da7a::1/64` | systemd-networkd files in `infra/etc/systemd/network/` (no `wg-quick`) |
| **nftables** | Default-drop firewall, NAT for clients, abuse limits, no client access to private or reserved addresses | `infra/etc/nftables.conf` |
| **unbound** | DNS resolver for clients, listening only on the tunnel addresses. No query logging, DNSSEC, QNAME minimisation | `infra/etc/unbound/unbound.conf.d/` |
| **nd4sd** | Keeps wg0's peers in step with the account API (details below) | Static binary plus a systemd unit in `infra/` |

Peers are never written to a config file. nd4sd adds and removes them at runtime, so a reboot leaves no trace of who was connected.

### nd4sd, the daemon
- **Sync:** every 60 seconds, fetches the active key list from the account API (each entry: public key, tunnel IPv4, tunnel IPv6, preshared key, expiry). It adds missing peers and removes ones that are gone or expired.
- **Idle wipe:** every 60 seconds, any peer with no handshake for 3 minutes is removed and re-added. This erases WireGuard's stored last IP and handshake time, so the live peer table shows only people connected right now.
- **No user logging:** it never logs keys, IPs or per-user traffic. At most it reports aggregate counts (peers connected, total bytes).
- **Locked down:** runs as its own user with only `CAP_NET_ADMIN`, under a strict systemd sandbox. It opens no listening port.
- **If the API is unreachable:** it keeps its current peers and retries, so an API outage doesn't take the VPN down.
- **Doesn't trust the list blindly:** every peer must have a valid key and exactly one address inside `10.64.0.0/16` and `fd64:da7a::/64`, never the server's. Anything else is skipped, so a bad or tampered list can't redirect other users' traffic.

## Accounts and keys

- **Account number:** 16 random digits, with no email or password. It's stored hashed in the account database.
- **Each account has:** up to 5 public keys (devices), plus a paid-until date.
- **Each key gets:** a fixed tunnel address (one IPv4 address from `10.64.0.0/16` and one IPv6 address from `fd64:da7a::/64`), assigned by the account API when it's registered.
- **Each key also gets:** a random WireGuard preshared key, made by the account API, stored encrypted and returned only when the key is registered (see "Post-quantum protection" below).
- **Making a config:** the website generates the keypair in the browser, sends only the public key, and builds the `.conf` file and QR code on the user's device.
- **Agents:** use the same account API as the website (see `llms.txt` and `openapi.json`).

**Decided: accounts and the website live on Cloudflare (Worker plus a database), never on a VPN server.** If we outgrow Cloudflare, they move to a dedicated account VPS. VPN servers only carry traffic.

## How VPN servers get the key list

VPN servers **pull**; the account side never connects to them.

- **One read-only endpoint** on the account side: `GET /relay/v1/peers`. It returns the active peers as JSON (public key, tunnel IPv4, tunnel IPv6, `preshared_key`, `expires_at`).
- Each VPN server has its own **relay token** (the `RELAY_TOKENS` secret, comma-separated), sent as `Authorization: Bearer`. A token can be revoked without touching the others.
- **HTTPS only.** nd4sd checks the certificate normally.
- **Nothing is reported back** about users. A VPN server can optionally report aggregate health (up, peer count) through the same channel later.

Why pull: the account side holds no SSH keys or credentials for VPN servers. If it's ever compromised, the worst it can do is serve a wrong key list, which gives someone free VPN access but no shell on a server.

The public API (website and key registration) is a separate set of endpoints on the same Worker. It never reaches the VPN servers either.

## What data exists, where and for how long

| Data | Where | Kept for |
|---|---|---|
| Live peer table (key, current IP, last handshake) | VPN server RAM | Only while connected; wiped 3 minutes after going idle |
| Connection tracking for NAT (tunnel address to destination) | VPN server RAM | Until the connection closes, at most 2 hours idle |
| DNS cache | VPN server RAM (unbound) | Normal record expiry times; no query log |
| Admin logs (SSH, sudo, services) | VPN server RAM (journald) | Max 1 day or 32 MB; no user data |
| Account number HMAC, public keys, tunnel addresses, encrypted preshared keys, paid-until | Account database | Deleted 90 days after paid-until passes (daily job) |
| Client IP for rate limits | Cloudflare rate-limit counters (memory) | About a minute |
| Open payments (Lightning invoice or Monero subaddress, linked to an account) | Account database | Deleted when credited; unpaid ones 7 days after expiry |
| Location vote | Account database | Until removed or the account is deleted |
| Currencies received by mail (code, name, date) | Account database | Public, permanent, not linked to accounts |
| Our own SSH logins | VPN server disk (`wtmp`, `lastlog`) | Kept on purpose: admin activity only |

## What lives on the VPN server

The complete list once the build is finished. Anything not here shouldn't exist:
- Debian packages: `nftables`, `unbound`, and `wireguard-tools` (nd4sd runs `wg`)
- The config files from `infra/etc/`
- `/usr/local/bin/nd4sd` and its systemd unit
- The WireGuard server private key (root-only file)

## Server resources

`no-osl-01`: 1 vCPU (Xeon E5-2660 v3, KVM), 1 GB RAM, 15 GB disk.
- **RAM and disk** are plenty: each peer is a few hundred bytes, and unbound needs about 30 MB.
- **CPU** is the likely limit. WireGuard on one older core probably manages a few hundred Mbit/s in total; the 0.9 load test measures it.
- **Bandwidth allowance:** check the EDIS plan's monthly traffic, since that decides how many users fit.

## Phases

1. **Base hardening** (done): SSH, firewall, kernel settings, logs in RAM.
2. **Tunnel by hand** (done): wg0 via networkd plus unbound, one test peer added by hand. IPv4, IPv6, DNS leak and speed tests passed (about 77 Mbit/s down, 45 up).
3. **nd4sd** (done, running): syncs peers from the API every minute, with idle wipe, address checks and a sandboxed service.
4. **Account API and website** (done, live): account numbers, key registration and browser-side config generation.
5. **Payments:** Lightning (built). Monero (built, needs a view-only wallet behind Workers VPC). Cash by mail through `POST /admin/v1/mail`.
6. **Launch prep:** website with setup guide, location voting, privacy policy, terms, cookies page, legal notice and credits (built; the unused waitlist was removed). Still to do: a postal address for the legal notice, Monero prices, and the legal checks below.

Open legal checks (for a lawyer or tax adviser, not website text):
- Whether Norway's IP address retention rule applies to a VPN. What we know so far (December 2026):
  - The rule is ekomloven § 2-8 a, in force since 1 January 2023. Providers of internet access must keep what's needed to match a public IP address and time to a subscriber for 12 months; keeping destinations is forbidden.
  - It is aimed at internet access providers (home broadband, mobile). We found no statement from Nkom about VPN services.
  - Other VPNs run servers in Norway on the reading that a VPN isn't internet access: Mullvad (Swedish) has Oslo servers and keeps no IP addresses.
  - An EU proposal could require VPNs to log IP addresses and connection times for up to 12 months, which would reach Norway through the EEA. Still a proposal.
  - Next step: ask a Norwegian lawyer, or Nkom directly, whether § 2-8 a covers a VPN service.
- Estonian tax registration for the income (entrepreneur account or FIE) and bookkeeping. VAT only applies above €40,000 a year.
- US tax reporting of worldwide income, including crypto, since the operator is a US citizen.
- US sanctions (OFAC) rules for selling a VPN as a US citizen; the terms ask people in sanctioned countries not to use it.

## Roadmap to 1.0

Each feature planned for the first stable release lands in its own minor version, with fixes as patches in between. 1.0.0 means everything below is built and has run cleanly for a while, not one big upgrade.

| Version | Name | Theme | What goes in |
|---|---|---|---|
| 0.6 | Filter | Clean up and harden | Move the Oslo server to Alpine running in RAM. DNSSEC for nodata4sale.net (see "To do later"). Answers on the open legal checks, at least Norwegian IP retention and Estonian tax registration. |
| 0.7 | Carbonate | Bring it to life | Telegram bot in the Worker: daily totals, payment and voucher alerts, an alert when a server stops syncing, `/stats`, `/status`, `/vouchers`. Only aggregate data, and only the operator's chat ID. Dev mode for sudo (below), replacing permanent NOPASSWD. |
| 0.8 | Keg | Payments and packaging | Monero live (view-only wallet). Cash by mail with a PO box, which also gives the legal notice its postal address. Final prices (target €1–2/month). |
| 0.9 | Tap | Ready to serve | New logo and favicon. Load and bandwidth testing on Oslo. A final review of every page. Then a test period: only fixes, as 0.9.x patches. |
| 1.0.0 | Altbier | Stable | Released when the 0.9 test period passes (below). |

**Dev mode for sudo (0.7 Carbonate):**
1. `sudo nd4s-dev on 4h` asks for the password once, then adds a file in `/etc/sudoers.d/` allowing passwordless sudo. A systemd timer deletes it when the time is up, whatever happens; `nd4s-dev off` ends it early, and `nd4s-dev status` shows the time left. The Telegram bot reports when dev mode starts and ends.
2. A permanent, narrow allowlist for routine deploys: one root-owned script (`nd4s-deploy`) that can only install nd4sd from a fixed path, restart it, show its log and run `wg show`. Nothing general (`cp`, `systemctl edit`), which would amount to full root.
- Before this: give the server user a real sudo password, kept in a password manager. Plain sudo password caching doesn't help, because agents open new SSH sessions without a terminal.

**The 0.9 test period:** at least 14 days on 0.9, and all of these done during it:
- no open bug that loses payments, breaks connections or exposes data;
- the server rebooted, and nd4sd updated, with every device reconnecting by itself;
- a real payment with each live method, and a real refund;
- a device added, upgraded and removed on every platform we list (Windows, macOS, iOS, Android, Linux);
- a restore drill: the server rebuilt from `infra/` and the backed-up WireGuard key;
- the Telegram alerts tested by stopping nd4sd on purpose.

After 1.0: Rosenpass (post-quantum phase 2), a second location (whichever city wins the vote), our own app with per-connection keys (phase 3), bare metal with memory encryption, extra ports (for example 443/UDP), multihop and Svalbard.

## Post-quantum protection

WireGuard's key exchange (Curve25519) could be broken by a future quantum computer, so traffic recorded today could be decrypted later. WireGuard's optional preshared key is mixed into every handshake and closes that gap, as long as it stays secret.

- **Phase 1 (built): a preshared key per device.** The account API makes 32 random bytes when a key is registered and stores them encrypted with AES-GCM (key derived from `ACCOUNT_HMAC_KEY`, the device's public key bound in). `POST /v1/devices` returns it once; the browser puts it in the config. The relay list hands it to nd4sd, which sets it through stdin so it never touches disk or the process list. It reaches the browser over Cloudflare's hybrid post-quantum TLS (X25519 + ML-KEM-768), and nd4sd's rustls (aws-lc-rs) offers the same. Works with the standard WireGuard apps. Devices added before it have no preshared key until they're added again.
  - Limit: the key is fixed for the device's lifetime and we hold it. Someone with the database, the Worker secret, recorded traffic and a future quantum computer could still decrypt.
- **Phase 2 (planned): Rosenpass** for Linux and macOS users, rotating the preshared key every 2 minutes with a post-quantum key exchange.
- **Phase 3 (later): our own app** that negotiates a fresh preshared key inside the tunnel on every connection, as Mullvad does. Same project as the key-rotating client.

## Logging policy

**Log what concerns the server's security and ours; never log what users do.**

| Logged (admin and security) | Never logged (users) |
|---|---|
| SSH logins and failures, `sudo` use | WireGuard handshakes, peers or endpoint IPs |
| Service starts, stops and crashes | DNS queries |
| Kernel errors, package updates | Connections passing through NAT |
| nd4sd errors and aggregate counts | Which key is connected, or when |

How the "never" column is enforced:
- WireGuard's kernel module doesn't log connections (its debug output stays off).
- No nftables rule uses `log`, and logging of odd-looking packets ("martians") is off.
- unbound runs with query logging off.
- nd4sd never prints keys, IPs or per-user numbers.
- Check: before launch, and after any change, search the logs for tunnel addresses (`10.64.`, `fd64:da7a:`) and public keys. They must never appear.

Admin logs stay in RAM (journald). `wtmp` and `lastlog` record only our own SSH logins, so they stay. Later, SSH and `sudo` logs could be shipped off the server to a box we control, so an intruder can't erase them.

## Recovery and rebuild

- **Reboot or crash:** systemd starts nftables, wg0, unbound and nd4sd. nd4sd fetches the key list within 60 seconds, and WireGuard apps reconnect by themselves. Expected downtime is about a minute.
- **Server lost entirely:** set up a new VPS from `infra/`, restore the WireGuard server private key, then point DNS at the new IP.
- **The WireGuard server private key must be backed up offline** (for example in a password manager). Every user's config pins the server's public key, so losing it breaks every config at once.
- **The account HMAC key (`ACCOUNT_HMAC_KEY`) must be backed up offline too.** Account numbers are looked up by their HMAC, so losing or changing the key locks every user out of their account.
- **Client configs use a hostname on a separate relay domain** (`no-osl-01.nodata4sale.net`), not an IP or the web domain (`nodata4sale.com`), as the endpoint. Moving servers only needs a DNS change, and relay DNS stays isolated from the website/API zone.

## Operating system: Debian now, Alpine later

The server runs Debian 13 for now. The plan is to move to **Alpine in diskless mode**:
- Alpine boots from a small read-only boot partition and runs entirely from RAM.
- Configs come from an *apkovl*, a tarball unpacked over the RAM filesystem at boot. We'd build it from `infra/`, so the repo really is the server.
- Packages come from a local cache on the boot partition.
- A reboot restores exactly the built state; nothing changed by hand survives.

What changes in the move: Alpine uses OpenRC instead of systemd, so the networkd, journald and systemd unit files need OpenRC equivalents (wg0 via `/etc/network/interfaces` or a start script, busybox syslogd with logs kept in RAM). nftables, sysctl, unbound and the nd4sd binary carry over unchanged.

On a VPS the hypervisor can still read RAM, so Alpine diskless is mainly for cleanliness and "nothing on disk" there. It becomes a real security gain on bare metal.

## Language: Rust for nd4sd

Rust compiles to one static binary (musl), so the server needs no runtime or libraries, and it's memory-safe without a garbage collector. Mullvad's own app is written in Rust. Rust projects do use libraries ("crates"), but they're compiled in at build time, so nothing extra is installed on the server. Keep crates few and check them with `cargo audit`. Go would be an equally good choice. Python or Node would mean a runtime and packages on every VPN server.

## Web and account side (`web/`)

- **TypeScript on a Cloudflare Worker, with a D1 database.** Rust stays on the VPN servers; TypeScript is native to Workers.
- **One API for everyone.** The same HTTP API, described in `public/openapi.json`, serves the website, scripts and agents.
- **Agents follow the same key rule.** They generate their own keypair and send only the public key; nothing creates private keys on the server.
- **Pages load nothing from other sites.** Every file comes from our own domain, and the CSP enforces it.
- **Links to other sites open in a new tab** (`target="_blank" rel="noopener"`), so nobody loses their place on our pages. Links within the site open in the same tab.
- **Machine-friendly:** structured error codes (`{ "error": { "code", "message" } }`), clear rate limits, `llms.txt`, and no bot challenges on the API.
- **Database:** `accounts` (HMAC of the account number, paid-until) and `keys` (public key, account, tunnel address index, encrypted preshared key). No emails or other timestamps. A new account's paid-until is its creation time, so the daily cleanup also removes accounts that were never paid.
- **Endpoints so far** (the account number goes in `Authorization: Bearer`, never in a URL):

  | Endpoint | What it does |
  |---|---|
  | `POST /v1/accounts` | Create an account; returns the number once |
  | `GET /v1/account` | Paid-until, active, devices |
  | `POST /v1/devices` | Register a public key (`{ "public_key": "…" }`); returns its tunnel addresses and preshared key. Needs paid time (otherwise `402 payment_required`). Registering the same key again returns the same device |
  | `DELETE /v1/devices/{public_key}` | Remove a device; the key is URL-encoded or URL-safe base64 |
  | `DELETE /v1/account` | Delete the account, its devices, vote and open payments |
  | `GET /v1/relays` | Public list of VPN servers: endpoint, public key, DNS, map position |
  | `GET /v1/locations` | Candidate locations with vote counts and goals |
  | `PUT /v1/vote`, `DELETE /v1/vote` | Cast, move or remove the account's one vote (`{ "location": "md-kiv" }`) |
  | `GET /v1/plans`, `POST /v1/invoices`, `GET /v1/invoices/{hash}` | Lightning top-ups (at most 5 open invoices per account) |
  | `GET /v1/monero/plans`, `POST /v1/monero/payments`, `GET /v1/monero/payments/{id}` | Monero top-ups: a new subaddress per payment (at most 5 open per account) |
  | `POST /v1/vouchers/redeem` | Redeem a voucher |
  | `GET /v1/mail` | Postal address, accepted cash currencies and rates, and the wall of currencies seen |
  | `POST /admin/v1/vouchers`, `POST /admin/v1/mail` | Admin token: create vouchers; credit an envelope |
  | `GET /relay/v1/peers` | For VPN servers only (relay token): active peers with addresses and `expires_at` (Unix time) |

- **Devices need paid time**, so unpaid accounts can't use up tunnel addresses.
- **Tunnel addresses** are handed out lowest-free-first in a single database statement, so two requests can't get the same address, and freed addresses are reused.
- **The relay list holds no account information:** just public keys, preshared keys, addresses and expiry. A VPN server can't tell which keys belong to the same account.
- **Rate limits per IP:** 5 new accounts and 30 logins per minute, using Cloudflare's rate-limit counters, so IPs are never stored by us.
- **Cloudflare request logging is off** for the Worker.
- **Cash by mail:** accepted currencies have a fixed monthly price and are credited in proportion. A currency never received before buys 30 days whatever the amount and goes on the public wall; a repeat of a non-accepted currency buys nothing. Prices and the postal address live in `src/mail.ts`.
- **Monero:** `monero-wallet-rpc` with a view-only wallet, reached through a `MONERO` Workers VPC binding (port 18082, `--disable-rpc-login`, bound to 127.0.0.1). Each payment gets a new subaddress; credited after 1 confirmation by the page or the 5-minute cron. Without the binding, Monero answers `503 monero_disabled`.
- **Location votes:** one per account. Candidates and goals live in `src/locations.ts`. Free accounts can vote, so votes can be stuffed with scripted accounts; the account rate limit slows that down.
- **The website** is static files in `web/public/`, served by the same Worker: one HTML file per page, `style.css`, and a small script per page on top of `common.js`. It loads nothing from other sites, and a strict Content-Security-Policy is set in `public/_headers`. Keys are generated with the browser's built-in X25519. The locations page draws the Earth in WebGL (`globe.js`) from NASA imagery in `public/globe/`: Blue Marble by day, Black Marble at night, split by the real day/night line, with clouds that part around live servers.

## Open decisions

1. Whether unbound should block ads and trackers by default, as an opt-in, or not at all.
2. Whether to offer extra WireGuard ports at launch, for networks that block 51820.
3. How long admin logs stay in RAM: currently 1 day; 7 days gives more time to notice an intrusion.

## To do later

- **DNSSEC for nodata4sale.net** (planned for 0.6 Filter). VPN apps connect to `no-osl-01.nodata4sale.net`, which is on Porkbun's nameservers without DNSSEC. A spoofed DNS answer can't break WireGuard's encryption (the server's public key is pinned in each config), but it could stop someone connecting. Fix: add the domain to Cloudflare (Free plan), keep the `no-osl-01` A and AAAA records as **DNS only** (proxying breaks WireGuard), delete Porkbun's parking and email forwarding records, switch the nameservers at Porkbun, then enable DNSSEC in Cloudflare and paste the DS record into Porkbun. Add the same SPF, DMARC, null MX and CAA records as nodata4sale.com.
