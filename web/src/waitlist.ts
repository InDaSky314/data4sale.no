import { clientKey, error, json } from "./http";

const MAX_EMAIL = 254;

function readEmail(body: unknown): string | null {
	const email = (body as { email?: unknown })?.email;
	if (typeof email !== "string") return null;
	const clean = email.trim().toLowerCase();
	if (clean.length > MAX_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return null;
	return clean;
}

async function emailFrom(request: Request): Promise<string | Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "email": "you@example.com" }');
	}
	return readEmail(body) ?? error(400, "invalid_email", "That doesn't look like an email address.");
}

export async function waitlistCount(env: Env): Promise<Response> {
	const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first<{ n: number }>();
	return json({ count: row?.n ?? 0 });
}

// Same answer whether or not the address was already on the list.
export async function joinWaitlist(request: Request, env: Env): Promise<Response> {
	const { success } = await env.CREATE_LIMIT.limit({ key: clientKey(request) });
	if (!success) return error(429, "rate_limited", "Too many requests. Try again in a minute.");

	const email = await emailFrom(request);
	if (email instanceof Response) return email;

	const today = new Date().toISOString().slice(0, 10);
	await env.DB.prepare("INSERT INTO waitlist (email, created_on) VALUES (?, ?) ON CONFLICT DO NOTHING")
		.bind(email, today)
		.run();
	return json({ joined: true }, 201);
}

// Same answer whether or not the address was on the list.
export async function leaveWaitlist(request: Request, env: Env): Promise<Response> {
	const { success } = await env.CREATE_LIMIT.limit({ key: clientKey(request) });
	if (!success) return error(429, "rate_limited", "Too many requests. Try again in a minute.");

	const email = await emailFrom(request);
	if (email instanceof Response) return email;

	await env.DB.prepare("DELETE FROM waitlist WHERE email = ?").bind(email).run();
	return json({ removed: true });
}
