import { hashAccountNumber, now } from "./accounts";
import { error, json } from "./http";
import { isAdmin } from "./vouchers";

// Where to send envelopes. null until we have a postal address; the site says so.
const MAIL_ADDRESS: string[] | null = null;

// Cash we take at a fixed price. Anything else follows the first-time rule.
const ACCEPTED = [
	{ code: "EUR", name: "Euro", per_month: 2 },
	{ code: "NOK", name: "Norwegian krone", per_month: 25 },
	{ code: "SEK", name: "Swedish krona", per_month: 25 },
	{ code: "DKK", name: "Danish krone", per_month: 15 },
	{ code: "USD", name: "US dollar", per_month: 2 },
	{ code: "GBP", name: "Pound sterling", per_month: 2 },
	{ code: "CHF", name: "Swiss franc", per_month: 2 },
];

const FIRST_TIME_DAYS = 30;

export async function mailInfo(env: Env): Promise<Response> {
	const { results } = await env.DB.prepare(
		"SELECT code, name, first_seen FROM currencies_seen ORDER BY first_seen, code",
	).all<{ code: string; name: string; first_seen: string }>();
	return json({ address: MAIL_ADDRESS, accepted: ACCEPTED, first_time_days: FIRST_TIME_DAYS, seen: results });
}

// Admin: credit an envelope. Body: { account_number, code, name, amount }.
export async function creditMail(request: Request, env: Env): Promise<Response> {
	if (!(await isAdmin(request, env))) return error(401, "invalid_admin_token", "Invalid admin token.");

	let body: { account_number?: unknown; code?: unknown; name?: unknown; amount?: unknown };
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "account_number", "code", "name", "amount" }');
	}

	const number = String(body.account_number ?? "").replace(/[\s-]/g, "");
	const code = String(body.code ?? "").trim().toUpperCase();
	const name = String(body.name ?? "").trim();
	const amount = Number(body.amount ?? 0);
	if (!/^\d{16}$/.test(number)) return error(400, "invalid_account", "account_number must be 16 digits.");
	if (!/^[A-Z0-9-]{2,16}$/.test(code)) return error(400, "invalid_code", "code: 2-16 letters, digits or dashes.");

	const hash = await hashAccountNumber(number, env.ACCOUNT_HMAC_KEY);
	const account = await env.DB.prepare("SELECT id FROM accounts WHERE number_hash = ?").bind(hash).first<{ id: number }>();
	if (!account) return error(404, "invalid_account", "No account with that number.");

	let days = 0;
	let rule: string;
	const accepted = ACCEPTED.find((c) => c.code === code);
	if (accepted) {
		days = Math.floor((amount / accepted.per_month) * 30);
		rule = "accepted";
	} else {
		if (!name) return error(400, "invalid_name", "A new currency needs a display name.");
		const today = new Date().toISOString().slice(0, 10);
		const inserted = await env.DB.prepare(
			"INSERT INTO currencies_seen (code, name, first_seen) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
		)
			.bind(code, name, today)
			.run();
		days = inserted.meta.changes === 1 ? FIRST_TIME_DAYS : 0;
		rule = days ? "first_time" : "already_seen";
	}

	if (days > 0) {
		await env.DB.prepare("UPDATE accounts SET paid_until = max(paid_until, ?) + ? WHERE id = ?")
			.bind(now(), days * 86400, account.id)
			.run();
	}
	return json({ rule, days_added: days });
}
