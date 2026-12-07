import { now, tunnelAddresses } from "./accounts";
import { clientKey, error, json } from "./http";

const encoder = new TextEncoder();

async function sha256(text: string): Promise<ArrayBuffer> {
	return crypto.subtle.digest("SHA-256", encoder.encode(text));
}

async function isRelay(request: Request, env: Env): Promise<boolean> {
	const { success } = await env.AUTH_LIMIT.limit({ key: `relay:${clientKey(request)}` });
	if (!success) return false;
	const header = request.headers.get("Authorization") ?? "";
	const token = header.replace(/^Bearer\s+/i, "");
	if (!token) return false;

	const given = await sha256(token);
	let match = false;
	for (const known of env.RELAY_TOKENS.split(",")) {
		const candidate = known.trim();
		if (candidate && crypto.subtle.timingSafeEqual(given, await sha256(candidate))) match = true;
	}
	return match;
}

export async function listPeers(request: Request, env: Env): Promise<Response> {
	if (!(await isRelay(request, env))) {
		return error(401, "invalid_relay_token", "Unknown relay token.");
	}

	const { results } = await env.DB.prepare(
		`SELECT k.public_key, k.addr, a.paid_until
		 FROM keys k JOIN accounts a ON a.id = k.account_id
		 WHERE a.paid_until > ?
		 ORDER BY k.addr`,
	)
		.bind(now())
		.all<{ public_key: string; addr: number; paid_until: number }>();

	return json({
		generated_at: now(),
		peers: results.map((p) => ({
			public_key: p.public_key,
			...tunnelAddresses(p.addr),
			expires_at: p.paid_until,
		})),
	});
}
