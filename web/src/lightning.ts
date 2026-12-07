import { type Account, now } from "./accounts";
import { error, json } from "./http";

const INVOICE_TTL_SECS = 900; // 15 minutes

export const PLANS = [
	{ id: "1d", label: "1 day", days: 1, amount_sats: 500 },
	{ id: "7d", label: "7 days", days: 7, amount_sats: 1500 },
	{ id: "30d", label: "30 days", days: 30, amount_sats: 4500 },
] as const;

type Provider = "coinos" | "phoenixd";

function iso(seconds: number): string {
	return new Date(seconds * 1000).toISOString();
}

function activeProvider(env: Env): Provider | null {
	if (env.COINOS_TOKEN?.trim()) return "coinos";
	if (env.PHOENIX_LIMITED?.trim() && env.PHOENIX) return "phoenixd";
	return null;
}

function phoenixAuthHeader(env: Env): string {
	return `Basic ${btoa(`:${env.PHOENIX_LIMITED.trim()}`)}`;
}

async function createProviderInvoice(
	provider: Provider,
	amountSats: number,
	description: string,
	env: Env,
): Promise<{ paymentHash: string; bolt11: string }> {
	if (provider === "coinos") {
		const res = await fetch("https://coinos.io/api/invoice", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${env.COINOS_TOKEN.trim()}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				invoice: {
					type: "lightning",
					amount: amountSats,
					fiat: false,
				},
			}),
		});
		if (!res.ok) throw new Error(`Coinos returned HTTP ${res.status}`);
		const data = (await res.json()) as { hash?: string; text?: string };
		if (!data.hash || !data.text) throw new Error("Coinos response missing hash or bolt11 text");
		return { paymentHash: data.hash, bolt11: data.text };
	}

	// phoenixd via Cloudflare Workers VPC (127.0.0.1:9740, receive-only password)
	const form = new URLSearchParams({
		description,
		amountSat: String(amountSats),
		expirySeconds: String(INVOICE_TTL_SECS),
	});
	const res = await env.PHOENIX.fetch("http://127.0.0.1:9740/createinvoice", {
		method: "POST",
		headers: {
			Authorization: phoenixAuthHeader(env),
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: form.toString(),
	});
	if (!res.ok) throw new Error(`phoenixd returned HTTP ${res.status}`);
	const data = (await res.json()) as { paymentHash?: string; serialized?: string };
	if (!data.paymentHash || !data.serialized) throw new Error("phoenixd response missing paymentHash or serialized");
	return { paymentHash: data.paymentHash, bolt11: data.serialized };
}

async function isProviderInvoicePaid(
	provider: Provider,
	paymentHash: string,
	expectedSats: number,
	env: Env,
): Promise<boolean> {
	if (provider === "coinos") {
		const res = await fetch(`https://coinos.io/api/invoice/${encodeURIComponent(paymentHash)}`, {
			headers: { Authorization: `Bearer ${env.COINOS_TOKEN.trim()}` },
		});
		if (!res.ok) return false;
		const data = (await res.json()) as { confirmed?: boolean | number; received?: number };
		return Boolean(data.confirmed) || (typeof data.received === "number" && data.received >= expectedSats);
	}

	const res = await env.PHOENIX.fetch(
		`http://127.0.0.1:9740/payments/incoming/${encodeURIComponent(paymentHash)}`,
		{ headers: { Authorization: phoenixAuthHeader(env) } },
	);
	if (!res.ok) return false;
	const data = (await res.json()) as { isPaid?: boolean; receivedSat?: number };
	return Boolean(data.isPaid) && (data.receivedSat ?? expectedSats) >= expectedSats;
}

export function listPlans(env: Env): Response {
	return json({
		lightning_enabled: activeProvider(env) !== null,
		plans: PLANS,
	});
}

export async function createInvoice(request: Request, account: Account, env: Env): Promise<Response> {
	const provider = activeProvider(env);
	if (!provider) {
		return error(503, "lightning_disabled", "Lightning top-ups are not configured yet.");
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "plan": "1d" | "7d" | "30d" }');
	}

	const planId = (body as { plan?: unknown })?.plan;
	const plan = PLANS.find((p) => p.id === planId);
	if (!plan) {
		return error(400, "invalid_plan", "Choose one of: 1d, 7d, 30d.");
	}

	let created: { paymentHash: string; bolt11: string };
	try {
		created = await createProviderInvoice(provider, plan.amount_sats, `nodata4sale ${plan.label}`, env);
	} catch {
		return error(502, "lightning_unavailable", "Could not create a Lightning invoice right now. Try again.");
	}

	const expiresAt = now() + INVOICE_TTL_SECS;
	await env.DB.prepare(
		"INSERT INTO pending_invoices (payment_hash, account_id, provider, days, amount_sats, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
	)
		.bind(created.paymentHash, account.id, provider, plan.days, plan.amount_sats, expiresAt)
		.run();

	return json(
		{
			payment_hash: created.paymentHash,
			bolt11: created.bolt11,
			plan: plan.id,
			days: plan.days,
			amount_sats: plan.amount_sats,
			expires_at: iso(expiresAt),
		},
		201,
	);
}

export async function checkInvoice(paymentHash: string, account: Account, env: Env): Promise<Response> {
	if (!/^[a-fA-F0-9]{16,128}$/.test(paymentHash)) {
		return error(400, "invalid_payment_hash", "Invalid payment hash.");
	}

	const row = await env.DB.prepare(
		"SELECT payment_hash, provider, days, amount_sats, expires_at FROM pending_invoices WHERE payment_hash = ? AND account_id = ?",
	)
		.bind(paymentHash, account.id)
		.first<{ payment_hash: string; provider: Provider; days: number; amount_sats: number; expires_at: number }>();

	if (!row) {
		return error(404, "invoice_not_found", "Invoice not found, expired, or already credited.");
	}

	const paid = await isProviderInvoicePaid(row.provider, row.payment_hash, row.amount_sats, env);
	if (paid) {
		// Atomic delete prevents double-crediting under concurrent polls.
		const consumed = await env.DB.prepare(
			"DELETE FROM pending_invoices WHERE payment_hash = ? AND account_id = ? RETURNING days",
		)
			.bind(row.payment_hash, account.id)
			.first<{ days: number }>();

		if (!consumed) {
			return json({ status: "paid", already_credited: true });
		}

		const base = Math.max(account.paid_until, now());
		const updated = base + consumed.days * 86400;
		await env.DB.prepare("UPDATE accounts SET paid_until = ? WHERE id = ?").bind(updated, account.id).run();

		return json({
			status: "paid",
			days_added: consumed.days,
			paid_until: iso(updated),
			active: true,
		});
	}

	if (row.expires_at <= now()) {
		await env.DB.prepare("DELETE FROM pending_invoices WHERE payment_hash = ?").bind(row.payment_hash).run();
		return json({ status: "expired" });
	}

	return json({
		status: "pending",
		expires_at: iso(row.expires_at),
	});
}

export async function deleteExpiredInvoices(env: Env): Promise<void> {
	await env.DB.prepare("DELETE FROM pending_invoices WHERE expires_at < ?").bind(now()).run();
}
