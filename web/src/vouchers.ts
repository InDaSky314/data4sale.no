import { type Account, now } from "./accounts";
import { clientKey, error, json } from "./http";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 chars, no 0/O/1/I
const CODE_LEN = 16;
const MAX_BATCH = 50;
const MAX_DAYS = 365;
const encoder = new TextEncoder();

function iso(seconds: number): string {
	return new Date(seconds * 1000).toISOString();
}

async function sha256(text: string): Promise<ArrayBuffer> {
	return crypto.subtle.digest("SHA-256", encoder.encode(text));
}

export async function isAdmin(request: Request, env: Env): Promise<boolean> {
	const expected = env.ADMIN_TOKEN?.trim();
	if (!expected) return false;
	const { success } = await env.AUTH_LIMIT.limit({ key: `admin:${clientKey(request)}` });
	if (!success) return false;
	const header = request.headers.get("Authorization") ?? "";
	const token = header.replace(/^Bearer\s+/i, "").trim();
	if (!token) return false;
	return crypto.subtle.timingSafeEqual(await sha256(token), await sha256(expected));
}

async function hashVoucher(code: string, secret: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`voucher:${code}`));
	return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function generateCode(): string {
	const bytes = new Uint8Array(CODE_LEN);
	crypto.getRandomValues(bytes);
	let raw = "";
	for (const b of bytes) raw += ALPHABET[b & 31];
	return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function normalizeCode(input: unknown): string | null {
	if (typeof input !== "string") return null;
	const clean = input.toUpperCase().replace(/[\s-]/g, "");
	if (clean.length !== CODE_LEN) return null;
	for (const ch of clean) {
		if (!ALPHABET.includes(ch)) return null;
	}
	return clean;
}

export async function createVouchers(request: Request, env: Env): Promise<Response> {
	if (!env.ADMIN_TOKEN?.trim()) {
		return error(503, "admin_disabled", "ADMIN_TOKEN is not configured.");
	}
	if (!(await isAdmin(request, env))) {
		return error(401, "invalid_admin_token", "Invalid admin token.");
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "days": 30, "count": 1 }');
	}

	const days = Number((body as { days?: unknown })?.days);
	const count = Number((body as { count?: unknown })?.count ?? 1);
	if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
		return error(400, "invalid_days", `days must be an integer between 1 and ${MAX_DAYS}.`);
	}
	if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) {
		return error(400, "invalid_count", `count must be an integer between 1 and ${MAX_BATCH}.`);
	}

	const codes: string[] = [];
	const statements: D1PreparedStatement[] = [];
	for (let i = 0; i < count; i++) {
		const formatted = generateCode();
		const clean = formatted.replace(/-/g, "");
		const hash = await hashVoucher(clean, env.ACCOUNT_HMAC_KEY);
		codes.push(formatted);
		statements.push(env.DB.prepare("INSERT INTO vouchers (code_hash, days) VALUES (?, ?)").bind(hash, days));
	}

	await env.DB.batch(statements);
	return json({ days, vouchers: codes }, 201);
}

export async function redeemVoucher(request: Request, account: Account, env: Env): Promise<Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "code": "XXXX-XXXX-XXXX-XXXX" }');
	}

	const clean = normalizeCode((body as { code?: unknown })?.code);
	if (!clean) {
		return error(400, "invalid_voucher", "Voucher code must be 16 valid characters (dashes and spaces ignored).");
	}

	const hash = await hashVoucher(clean, env.ACCOUNT_HMAC_KEY);
	const consumed = await env.DB.prepare("DELETE FROM vouchers WHERE code_hash = ? RETURNING days")
		.bind(hash)
		.first<{ days: number }>();

	if (!consumed) {
		return error(404, "invalid_voucher", "Invalid or already-used voucher code.");
	}

	// Computed in the database, so a payment credited at the same moment isn't overwritten.
	const updated = await env.DB.prepare("UPDATE accounts SET paid_until = max(paid_until, ?) + ? WHERE id = ? RETURNING paid_until")
		.bind(now(), consumed.days * 86400, account.id)
		.first<{ paid_until: number }>();

	return json({
		days_added: consumed.days,
		paid_until: iso(updated?.paid_until ?? now()),
		active: true,
	});
}
