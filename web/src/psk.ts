// WireGuard preshared keys. Mixed into every handshake, they keep recorded traffic safe
// even if a future quantum computer breaks WireGuard's Curve25519 key exchange.
// They're stored encrypted, so a leaked database alone doesn't reveal them.

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function newPresharedKey(): string {
	return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

// The encryption key is derived from the Worker's existing secret, so there's nothing new to manage.
async function storageKey(secret: string): Promise<CryptoKey> {
	const hmacKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const raw = await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode("preshared-key storage v1"));
	return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// The device's public key is bound in, so an encrypted key can't be moved to another device.
export async function sealPresharedKey(psk: string, publicKey: string, secret: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const sealed = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(publicKey) },
		await storageKey(secret),
		fromBase64(psk),
	);
	return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}

export async function openPresharedKey(stored: string | null, publicKey: string, secret: string): Promise<string | null> {
	if (!stored) return null;
	const [iv, sealed] = stored.split(".");
	const plain = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(publicKey) },
		await storageKey(secret),
		fromBase64(sealed),
	);
	return toBase64(new Uint8Array(plain));
}
