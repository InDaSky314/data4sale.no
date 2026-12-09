// WireGuard keys are generated with the browser's own X25519. The private key never leaves the page.

function fromBase64Url(s) {
	return s.replace(/-/g, "+").replace(/_/g, "/") + "=";
}

export async function generateKeypair() {
	const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
	const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
	return { privateKey: fromBase64Url(jwk.d), publicKey: fromBase64Url(jwk.x) };
}

// presharedKey protects recorded traffic against future quantum computers.
export function buildWgConf({ privateKey, ipv4, ipv6, presharedKey, relay }) {
	return [
		"[Interface]",
		`PrivateKey = ${privateKey}`,
		`Address = ${ipv4}/32, ${ipv6}/128`,
		`DNS = ${relay.dns.join(", ")}`,
		"",
		"[Peer]",
		`PublicKey = ${relay.public_key}`,
		...(presharedKey ? [`PresharedKey = ${presharedKey}`] : []),
		`Endpoint = ${relay.endpoint}`,
		"AllowedIPs = 0.0.0.0/0, ::/0",
		"",
	].join("\n");
}
