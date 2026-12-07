import { tunnelAddresses } from "./accounts";
import { error, hasToken, json, now } from "./http";

// For VPN servers only: the active peers, with their tunnel addresses and expiry.
export async function listPeers(request: Request, env: Env): Promise<Response> {
	if (!(await hasToken(request, env, "relay", env.RELAY_TOKENS.split(",")))) {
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
