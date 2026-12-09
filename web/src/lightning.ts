import type { Account } from "./accounts";
import { error, iso, json, now } from "./http";

const INVOICE_TTL_SECS = 900; // 15 minutes
// Unpaid invoices stay checkable this long after they expire, because a provider's own
// invoice can outlive our 15 minutes (Coinos isn't given an expiry). The cron credits any
// late payment it finds, then deletes rows older than this.
const LATE_PAYMENT_GRACE_SECS = 7 * 86400;
// Provider lookups per cron run, kept under the Workers subrequest limit.
const SWEEP_BATCH = 40;
// Open invoices per account, so nobody can fill the database with unpaid ones.
const MAX_OPEN_INVOICES = 5;

export const PLANS = [
	{ id: "1d", label: "1 day", days: 1, amount_sats: 500 },
	{ id: "7d", label: "7 days", days: 7, amount_sats: 1500 },
	{ id: "30d", label: "30 days", days: 30, amount_sats: 4500 },
] as const;

type Provider = "coinos" | "phoenixd";

function providerAvailable(provider: Provider, env: Env): boolean {
	return provider === "coinos" ? Boolean(env.COINOS_TOKEN?.trim()) : Boolean(env.PHOENIX_LIMITED?.trim() && env.PHOENIX);
}

// Coinos when its token is set, otherwise phoenixd.
function activeProvider(env: Env): Provider | null {
	if (providerAvailable("coinos", env)) return "coinos";
	if (providerAvailable("phoenixd", env)) return "phoenixd";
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
	if (!providerAvailable(provider, env)) return false;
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

/**
 * Credits a paid invoice exactly once. The extension and the delete run in one D1 batch
 * (a single transaction), and the new paid_until is computed inside the database, so two
 * invoices settling at once both count and a failure can't consume an invoice uncredited.
 * Returns the days added, or null if the invoice was already credited.
 */
async function creditInvoice(paymentHash: string, env: Env): Promise<{ days: number; accountId: number } | null> {
	const [, deleted] = await env.DB.batch([
		env.DB.prepare(
			`UPDATE accounts
			 SET paid_until = max(paid_until, ?1) + (SELECT days FROM pending_invoices WHERE payment_hash = ?2) * 86400
			 WHERE id = (SELECT account_id FROM pending_invoices WHERE payment_hash = ?2)`,
		).bind(now(), paymentHash),
		env.DB.prepare("DELETE FROM pending_invoices WHERE payment_hash = ? RETURNING days, account_id").bind(paymentHash),
	]);
	const row = (deleted.results as { days: number; account_id: number }[])[0];
	return row ? { days: row.days, accountId: row.account_id } : null;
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

	const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_invoices WHERE account_id = ? AND expires_at > ?")
		.bind(account.id, now())
		.first<{ n: number }>();
	if ((open?.n ?? 0) >= MAX_OPEN_INVOICES) {
		return error(429, "too_many_invoices", `You have ${MAX_OPEN_INVOICES} open invoices. Pay one or wait 15 minutes.`);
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
		const credited = await creditInvoice(row.payment_hash, env);
		const fresh = await env.DB.prepare("SELECT paid_until FROM accounts WHERE id = ?")
			.bind(account.id)
			.first<{ paid_until: number }>();
		const paidUntil = fresh?.paid_until ?? account.paid_until;
		if (!credited) {
			return json({ status: "paid", already_credited: true, paid_until: iso(paidUntil), active: paidUntil > now() });
		}
		return json({ status: "paid", days_added: credited.days, paid_until: iso(paidUntil), active: paidUntil > now() });
	}

	// Not paid yet. Expired rows are kept (the cron deletes them later), so a payment that
	// lands after our 15 minutes is still credited instead of lost.
	if (row.expires_at <= now()) {
		return json({ status: "expired" });
	}

	return json({
		status: "pending",
		expires_at: iso(row.expires_at),
	});
}

/**
 * Cron: credit paid invoices without waiting for the customer's browser to ask, then
 * delete unpaid ones once the grace period is over.
 * recentOnly: the frequent run only looks at invoices that are new or just expired;
 * the daily run looks at all of them before deleting.
 */
export async function sweepInvoices(env: Env, recentOnly: boolean): Promise<void> {
	const t = now();
	const since = recentOnly ? t - 3600 : 0;
	const { results } = await env.DB.prepare(
		"SELECT payment_hash, provider, amount_sats FROM pending_invoices WHERE expires_at > ? ORDER BY expires_at DESC LIMIT ?",
	)
		.bind(since, SWEEP_BATCH)
		.all<{ payment_hash: string; provider: Provider; amount_sats: number }>();

	for (const row of results) {
		try {
			if (await isProviderInvoicePaid(row.provider, row.payment_hash, row.amount_sats, env)) {
				await creditInvoice(row.payment_hash, env);
			}
		} catch {
			// Provider unreachable: try again on the next run.
		}
	}

	if (!recentOnly) {
		await env.DB.prepare("DELETE FROM pending_invoices WHERE expires_at < ?")
			.bind(t - LATE_PAYMENT_GRACE_SECS)
			.run();
	}
}
