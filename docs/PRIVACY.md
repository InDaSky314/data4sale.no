# Privacy and logging

> **Draft.** The published version is `web/public/privacy.html`; keep the two in step. Sections marked TODO must be filled in before launch. Keep this page in step with the logging policy in `ARCHITECTURE.md`: if one changes, update the other.

## We don't log what you do

No traffic, DNS queries, connection times, IP addresses or bandwidth. Ever.

## What we do keep

| What | Where | How long |
|---|---|---|
| Account number (hashed), public keys, tunnel addresses, paid-until date | Account database (Cloudflare, never on VPN servers) | Deleted 90 days after your paid time runs out (unpaid accounts: 90 days after creation) |
| Your IP, for rate limiting account creation and logins | Cloudflare's rate-limit counters, in memory | About a minute; never written to our database |
| Live WireGuard state: your key, current IP, last handshake | VPN server RAM | Only while connected; wiped 3 minutes after you go idle |
| Active connections passing through NAT | VPN server RAM | Until the connection closes, at most 2 hours idle |
| Server admin logs: our own SSH logins, `sudo`, service and kernel errors | VPN server RAM | 1 day, lost on reboot. Contains no user data |
| Server totals: connected peers, total bandwidth | — | Aggregate numbers only |
| Open Lightning invoice: payment hash, your account, plan, amount, expiry | Account database | Deleted the moment the payment is credited. Unpaid invoices: deleted 7 days after they expire |
| Lightning payment: amount, payment hash, time | Coinos (coinos.io), the Lightning wallet we receive into | Kept by Coinos under its own policy. Coinos never gets your account number |
| Prepaid voucher code (hashed) and its number of days | Account database | Deleted when redeemed |
| Cash and beer | Envelope destroyed once the account is activated | — |

## Payments

**Bitcoin Lightning.** Payments go to our wallet at [Coinos](https://coinos.io), a custodial Lightning service. We chose it so we don't have to pay to open our own Lightning channel before we have users.

- **What Coinos sees:** each invoice's amount, its payment hash, and when it was created and paid. That's the same as any Lightning wallet sees for the payments it receives.
- **What Coinos doesn't see:** your account number, your devices, or anything about your VPN use. Invoices carry no description, so Coinos only knows that someone paid us a given amount.
- **The payer:** Lightning routing normally hides who paid from the receiver. Your own wallet or Lightning provider may know you paid; that's between you and them.
- **What we keep:** while an invoice is open, our database links its payment hash to your account so we know whom to credit. That row is deleted the moment the payment is credited. After that, nothing on our side connects your account to a payment. Unpaid invoices are deleted 7 days after they expire. (We keep them that long so a late payment is still credited.)
- **If we move to our own Lightning node,** Coinos drops out and this section will change before we switch.

**Vouchers.** Voucher codes are stored only as hashes and are deleted when redeemed, so no spent voucher links back to an account.

**Cash and beer.** The envelope is destroyed once the account is activated.

## Website and Cloudflare

TODO: what the account Worker logs, and whether Cloudflare request logging is on or off. State plainly that Cloudflare hosts the account side.

## Who runs this

nodata4sale.com is a proof of concept run by an individual, not a company and not an audited service. We comply with valid Norwegian legal orders, but we have nothing to hand over beyond what's in the table above.

TODO: confirm whether Norwegian IP-retention rules apply before launch. If they do, this page must change.

## Check it yourself

Every server configuration is public in [`infra/`](../infra/).
