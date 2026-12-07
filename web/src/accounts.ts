import { clientKey, error, json } from "./http";

export const MAX_DEVICES = 5;
const DELETE_AFTER_EXPIRY_DAYS = 90;
const encoder = new TextEncoder();

export type Account = { id: number; paid_until: number };

export function now(): number {
	return Math.floor(Date.now() / 1000);
}

function iso(seconds: number): string {
	return new Date(seconds * 1000).toISOString();
}

function newAccountNumber(): string {
	const digits: number[] = [];
	const bytes = new Uint8Array(32);
	while (digits.length < 16) {
		crypto.getRandomValues(bytes);
		for (const b of bytes) {
			if (b < 250 && digits.length < 16) digits.push(b % 10);
		}
	}
	return digits.join("");
}

export async function hashAccountNumber(number: string, secret: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(number));
	return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function tunnelAddresses(addr: number): { ipv4: string; ipv6: string } {
	return {
		ipv4: `10.64.${addr >> 8}.${addr & 255}`,
		ipv6: `fd64:da7a::${addr.toString(16)}`,
	};
}

export async function authenticate(request: Request, env: Env): Promise<Account | Response> {
	const { success } = await env.AUTH_LIMIT.limit({ key: clientKey(request) });
	if (!success) return error(429, "rate_limited", "Too many attempts. Try again in a minute.");

	const header = request.headers.get("Authorization") ?? "";
	const number = header.replace(/^Bearer\s+/i, "").replace(/[\s-]/g, "");
	if (!/^\d{16}$/.test(number)) {
		return error(401, "invalid_account", "Send your 16-digit account number as: Authorization: Bearer <number>");
	}

	const hash = await hashAccountNumber(number, env.ACCOUNT_HMAC_KEY);
	const account = await env.DB.prepare("SELECT id, paid_until FROM accounts WHERE number_hash = ?")
		.bind(hash)
		.first<Account>();
	return account ?? error(401, "invalid_account", "No account with that number.");
}

export async function createAccount(request: Request, env: Env): Promise<Response> {
	const { success } = await env.CREATE_LIMIT.limit({ key: clientKey(request) });
	if (!success) return error(429, "rate_limited", "Too many new accounts. Try again in a minute.");

	const created = now();
	for (let attempt = 0; attempt < 3; attempt++) {
		const number = newAccountNumber();
		const hash = await hashAccountNumber(number, env.ACCOUNT_HMAC_KEY);
		const result = await env.DB.prepare(
			"INSERT INTO accounts (number_hash, paid_until) VALUES (?, ?) ON CONFLICT DO NOTHING",
		)
			.bind(hash, created)
			.run();
		if (result.meta.changes === 1) {
			return json(
				{
					account_number: number,
					paid_until: iso(created),
					active: false,
					max_devices: MAX_DEVICES,
					note: "Save this number. It is the only way into your account and cannot be recovered.",
				},
				201,
			);
		}
	}
	return error(500, "internal", "Could not create an account. Try again.");
}

export async function getAccount(account: Account, env: Env): Promise<Response> {
	const { results } = await env.DB.prepare("SELECT public_key, addr FROM keys WHERE account_id = ? ORDER BY addr")
		.bind(account.id)
		.all<{ public_key: string; addr: number }>();

	const vote = await env.DB.prepare("SELECT location FROM votes WHERE account_id = ?")
		.bind(account.id)
		.first<{ location: string }>();

	return json({
		paid_until: iso(account.paid_until),
		active: account.paid_until > now(),
		max_devices: MAX_DEVICES,
		devices: results.map((k) => ({ public_key: k.public_key, ...tunnelAddresses(k.addr) })),
		vote: vote?.location ?? null,
	});
}

export async function deleteExpiredAccounts(env: Env): Promise<void> {
	const cutoff = now() - DELETE_AFTER_EXPIRY_DAYS * 86400;
	await env.DB.batch([
		env.DB.prepare("DELETE FROM keys WHERE account_id IN (SELECT id FROM accounts WHERE paid_until < ?)").bind(cutoff),
		env.DB.prepare("DELETE FROM votes WHERE account_id IN (SELECT id FROM accounts WHERE paid_until < ?)").bind(cutoff),
		env.DB.prepare("DELETE FROM accounts WHERE paid_until < ?").bind(cutoff),
	]);
}

export async function deleteAccount(account: Account, env: Env): Promise<Response> {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM keys WHERE account_id = ?").bind(account.id),
		env.DB.prepare("DELETE FROM votes WHERE account_id = ?").bind(account.id),
		env.DB.prepare("DELETE FROM pending_invoices WHERE account_id = ?").bind(account.id),
		env.DB.prepare("DELETE FROM pending_monero WHERE account_id = ?").bind(account.id),
		env.DB.prepare("DELETE FROM accounts WHERE id = ?").bind(account.id),
	]);
	return json({ deleted: true });
}
