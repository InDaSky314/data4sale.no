# web

The account side and website: a Cloudflare Worker (TypeScript) with a D1 database. It never runs on or connects to VPN servers; they fetch the key list from it.

## Local development

No Cloudflare account or domain needed. First, create the local secrets (once):

```bash
printf 'ACCOUNT_HMAC_KEY="%s"\nRELAY_TOKENS="%s"\nADMIN_TOKEN="%s"\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .dev.vars
```

Then:

```bash
npm install
npm run db:migrate
npm run dev
```

The Worker then runs at http://localhost:8787:

```bash
curl -X POST localhost:8787/v1/accounts
```

```bash
curl -H "Authorization: Bearer <account number>" localhost:8787/v1/account
```

Adding a device needs paid time. Locally you can give every account 30 days with:

```bash
npx wrangler d1 execute data4sale --local --command "UPDATE accounts SET paid_until = unixepoch() + 30*86400"
```

```bash
curl -X POST -H "Authorization: Bearer <account number>" -d '{"public_key":"<WireGuard public key>"}' localhost:8787/v1/devices
```

All endpoints are listed in `docs/ARCHITECTURE.md`.

| Script | What it does |
|---|---|
| `npm run dev` | Runs the Worker locally with a local database |
| `npm run db:migrate` | Applies `migrations/` to the local database |
| `npm run types` | Generates `worker-configuration.d.ts` (Cloudflare's runtime types) |
| `npm run typecheck` | Regenerates the types, then checks the TypeScript |
| `npm test` | API tests against the local Worker (start `npm run dev` first; wait a minute between runs because of the rate limits) |

Local state (the database) lives in `.wrangler/` and isn't committed, and neither are the generated types. Secrets for local development go in `.dev.vars`, also not committed.
