// Shared helpers: responses, time, hashing and token checks.

const encoder = new TextEncoder();

// API responses are data only: never rendered, framed or sniffed as HTML.
const API_HEADERS = {
	"Cache-Control": "no-store",
	"Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"Strict-Transport-Security": "max-age=31536000",
};

export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: API_HEADERS });
}

export function error(status: number, code: string, message: string): Response {
	return json({ error: { code, message } }, status);
}

export function clientKey(request: Request): string {
	return request.headers.get("CF-Connecting-IP") ?? "local";
}

export function now(): number {
	return Math.floor(Date.now() / 1000);
}

export function iso(seconds: number): string {
	return new Date(seconds * 1000).toISOString();
}

export function bearer(request: Request): string {
	return (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
}

export async function hmac(text: string, secret: string): Promise<string> {
	const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign",
	]);
	const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
	return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// True if the request's bearer token matches one of the allowed tokens.
// Rate-limited per IP, and compared in constant time.
export async function hasToken(request: Request, env: Env, scope: string, allowed: string[]): Promise<boolean> {
	const { success } = await env.AUTH_LIMIT.limit({ key: `${scope}:${clientKey(request)}` });
	const token = bearer(request);
	if (!success || !token) return false;

	const sha256 = (text: string) => crypto.subtle.digest("SHA-256", encoder.encode(text));
	const given = await sha256(token);
	let match = false;
	for (const candidate of allowed.map((t) => t.trim()).filter(Boolean)) {
		if (crypto.subtle.timingSafeEqual(given, await sha256(candidate))) match = true;
	}
	return match;
}

export function isAdmin(request: Request, env: Env): Promise<boolean> {
	return hasToken(request, env, "admin", [env.ADMIN_TOKEN ?? ""]);
}
