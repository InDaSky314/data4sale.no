import { type Account, MAX_DEVICES, tunnelAddresses } from "./accounts";
import { error, json, now } from "./http";
import { newPresharedKey, openPresharedKey, sealPresharedKey } from "./psk";

type KeyRow = { public_key: string; account_id: number; addr: number; psk: string | null };

const ALLOCATE_AND_INSERT = `
INSERT INTO keys (public_key, account_id, addr, psk)
SELECT ?1, ?2, (
    SELECT MIN(c) FROM (
        SELECT 2 AS c WHERE NOT EXISTS (SELECT 1 FROM keys WHERE addr = 2)
        UNION ALL
        SELECT k.addr + 1 FROM keys k
        WHERE k.addr < 65534 AND NOT EXISTS (SELECT 1 FROM keys n WHERE n.addr = k.addr + 1)
    )
), ?4
WHERE (SELECT COUNT(*) FROM keys WHERE account_id = ?2) < ?3
ON CONFLICT DO NOTHING`;

export function normalizePublicKey(input: unknown): string | null {
	if (typeof input !== "string") return null;
	const key = input.trim().replace(/-/g, "+").replace(/_/g, "/");
	if (!/^[A-Za-z0-9+/]{43}=$/.test(key)) return null;
	const bytes = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
	if (bytes.length !== 32 || bytes.every((b) => b === 0)) return null;
	if (btoa(String.fromCharCode(...bytes)) !== key) return null;
	return key;
}

// Only the device's own registration returns its preshared key (null for devices added before we had them).
async function device(row: KeyRow, env: Env) {
	const psk = await openPresharedKey(row.psk, row.public_key, env.ACCOUNT_HMAC_KEY);
	return { public_key: row.public_key, ...tunnelAddresses(row.addr), preshared_key: psk };
}

async function findKey(env: Env, publicKey: string): Promise<KeyRow | null> {
	return env.DB.prepare("SELECT public_key, account_id, addr, psk FROM keys WHERE public_key = ?")
		.bind(publicKey)
		.first<KeyRow>();
}

async function deviceCount(env: Env, accountId: number): Promise<number> {
	const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM keys WHERE account_id = ?").bind(accountId).first<{ n: number }>();
	return row?.n ?? 0;
}

export async function registerDevice(request: Request, account: Account, env: Env): Promise<Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "public_key": "<WireGuard public key>" }');
	}
	const publicKey = normalizePublicKey((body as { public_key?: unknown })?.public_key);
	if (!publicKey) {
		return error(400, "invalid_public_key", "public_key must be a WireGuard public key: 44 characters of base64.");
	}
	if (account.paid_until <= now()) {
		return error(402, "payment_required", "This account has no paid time. Add time before adding devices.");
	}

	const psk = await sealPresharedKey(newPresharedKey(), publicKey, env.ACCOUNT_HMAC_KEY);
	for (let attempt = 0; attempt < 3; attempt++) {
		const existing = await findKey(env, publicKey);
		if (existing) {
			return existing.account_id === account.id
				? json(await device(existing, env))
				: error(409, "key_in_use", "This public key is registered to another account. Generate a new keypair.");
		}
		if ((await deviceCount(env, account.id)) >= MAX_DEVICES) {
			return error(409, "device_limit", `This account already has ${MAX_DEVICES} devices. Remove one first.`);
		}

		try {
			const result = await env.DB.prepare(ALLOCATE_AND_INSERT).bind(publicKey, account.id, MAX_DEVICES, psk).run();
			if (result.meta.changes === 1) {
				const created = await findKey(env, publicKey);
				if (created) return json(await device(created, env), 201);
			}
		} catch {
			return error(503, "address_pool_full", "No tunnel addresses left on this service.");
		}
	}
	return error(500, "internal", "Could not add the device. Try again.");
}

export async function removeDevice(encodedKey: string, account: Account, env: Env): Promise<Response> {
	let publicKey: string | null;
	try {
		publicKey = normalizePublicKey(decodeURIComponent(encodedKey));
	} catch {
		publicKey = null;
	}
	if (!publicKey) {
		return error(400, "invalid_public_key", "Put the URL-encoded WireGuard public key in the path.");
	}

	const result = await env.DB.prepare("DELETE FROM keys WHERE public_key = ? AND account_id = ?")
		.bind(publicKey, account.id)
		.run();
	return result.meta.changes === 1
		? json({ removed: publicKey })
		: error(404, "device_not_found", "No device with that public key on this account.");
}
