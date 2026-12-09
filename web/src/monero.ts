import type { Account } from "./accounts";
import { error, iso, json, now } from "./http";

// Monero is received by a view-only wallet (monero-wallet-rpc) that can see payments but
// cannot spend them. The Worker reaches it privately through Workers VPC, like phoenixd.
// Until the MONERO binding exists in wrangler.jsonc, Monero top-ups answer 503.
declare global {
	interface Env {
		MONERO?: Fetcher;
	}
}

const ATOMIC_PER_XMR = 1_000_000_000_000;
const PAYMENT_TTL_SECS = 3600;
const LATE_PAYMENT_GRACE_SECS = 7 * 86400;
const MIN_CONFIRMATIONS = 1;
const SWEEP_BATCH = 40;
// Open payments per account, so nobody can fill the database with unpaid ones.
const MAX_OPEN_PAYMENTS = 5;

// Prices in XMR. Set before launch.
export const XMR_PLANS = [
	{ id: "30d", label: "30 days", days: 30, xmr: "0.01" },
	{ id: "365d", label: "365 days", days: 365, xmr: "0.1" },
] as const;

function atomic(xmr: string): number {
	const [whole, frac = ""] = xmr.split(".");
	return Number(whole) * ATOMIC_PER_XMR + Number(frac.padEnd(12, "0"));
}

async function rpc<T>(env: Env, method: string, params: unknown): Promise<T> {
	if (!env.MONERO) throw new Error("Monero wallet not configured");
	const res = await env.MONERO.fetch("http://127.0.0.1:18082/json_rpc", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: "0", method, params }),
	});
	if (!res.ok) throw new Error(`monero-wallet-rpc returned HTTP ${res.status}`);
	const data = (await res.json()) as { result?: T; error?: { message: string } };
	if (!data.result) throw new Error(data.error?.message ?? "monero-wallet-rpc returned no result");
	return data.result;
}

async function receivedAtomic(env: Env, addressIndex: number): Promise<number> {
	const result = await rpc<{ in?: { amount: number; confirmations: number }[] }>(env, "get_transfers", {
		in: true,
		account_index: 0,
		subaddr_indices: [addressIndex],
	});
	return (result.in ?? []).filter((t) => t.confirmations >= MIN_CONFIRMATIONS).reduce((sum, t) => sum + t.amount, 0);
}

// Same pattern as creditInvoice in lightning.ts: extend and delete in one transaction.
async function creditPayment(addressIndex: number, env: Env): Promise<number | null> {
	const [, deleted] = await env.DB.batch([
		env.DB.prepare(
			`UPDATE accounts
			 SET paid_until = max(paid_until, ?1) + (SELECT days FROM pending_monero WHERE address_index = ?2) * 86400
			 WHERE id = (SELECT account_id FROM pending_monero WHERE address_index = ?2)`,
		).bind(now(), addressIndex),
		env.DB.prepare("DELETE FROM pending_monero WHERE address_index = ? RETURNING days").bind(addressIndex),
	]);
	const row = (deleted.results as { days: number }[])[0];
	return row ? row.days : null;
}

export function listXmrPlans(env: Env): Response {
	return json({ monero_enabled: Boolean(env.MONERO), plans: XMR_PLANS });
}

export async function createXmrPayment(request: Request, account: Account, env: Env): Promise<Response> {
	if (!env.MONERO) return error(503, "monero_disabled", "Monero top-ups are not configured yet.");

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "plan": "30d" | "365d" }');
	}
	const plan = XMR_PLANS.find((p) => p.id === (body as { plan?: unknown })?.plan);
	if (!plan) return error(400, "invalid_plan", "Choose one of: 30d, 365d.");

	const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_monero WHERE account_id = ? AND expires_at > ?")
		.bind(account.id, now())
		.first<{ n: number }>();
	if ((open?.n ?? 0) >= MAX_OPEN_PAYMENTS) {
		return error(429, "too_many_payments", `You have ${MAX_OPEN_PAYMENTS} open payments. Pay one or wait for one to expire.`);
	}

	let created: { address: string; address_index: number };
	try {
		created = await rpc(env, "create_address", { account_index: 0 });
	} catch {
		return error(502, "monero_unavailable", "Could not create a Monero address right now. Try again.");
	}

	const expiresAt = now() + PAYMENT_TTL_SECS;
	await env.DB.prepare(
		"INSERT INTO pending_monero (address_index, address, account_id, days, amount_atomic, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
	)
		.bind(created.address_index, created.address, account.id, plan.days, atomic(plan.xmr), expiresAt)
		.run();

	return json(
		{
			id: created.address_index,
			address: created.address,
			amount_xmr: plan.xmr,
			plan: plan.id,
			days: plan.days,
			expires_at: iso(expiresAt),
		},
		201,
	);
}

export async function checkXmrPayment(id: string, account: Account, env: Env): Promise<Response> {
	if (!/^\d{1,10}$/.test(id)) return error(400, "invalid_payment_id", "Invalid payment id.");

	const row = await env.DB.prepare(
		"SELECT address_index, amount_atomic, expires_at FROM pending_monero WHERE address_index = ? AND account_id = ?",
	)
		.bind(Number(id), account.id)
		.first<{ address_index: number; amount_atomic: number; expires_at: number }>();
	if (!row) return error(404, "payment_not_found", "Payment not found, expired, or already credited.");

	let received = 0;
	try {
		received = await receivedAtomic(env, row.address_index);
	} catch {
		return error(502, "monero_unavailable", "Could not check the payment right now. Try again.");
	}

	if (received >= row.amount_atomic) {
		const days = await creditPayment(row.address_index, env);
		const fresh = await env.DB.prepare("SELECT paid_until FROM accounts WHERE id = ?")
			.bind(account.id)
			.first<{ paid_until: number }>();
		const paidUntil = fresh?.paid_until ?? account.paid_until;
		return json({ status: "paid", days_added: days ?? 0, paid_until: iso(paidUntil), active: paidUntil > now() });
	}
	if (row.expires_at <= now()) return json({ status: "expired" });
	return json({ status: received > 0 ? "partial" : "pending", expires_at: iso(row.expires_at) });
}

// Cron: credit payments nobody is waiting on, then delete old unpaid ones.
export async function sweepXmrPayments(env: Env, recentOnly: boolean): Promise<void> {
	if (!env.MONERO) return;
	const t = now();
	const { results } = await env.DB.prepare(
		"SELECT address_index, amount_atomic FROM pending_monero WHERE expires_at > ? ORDER BY expires_at DESC LIMIT ?",
	)
		.bind(recentOnly ? t - 3 * 3600 : 0, SWEEP_BATCH)
		.all<{ address_index: number; amount_atomic: number }>();

	for (const row of results) {
		try {
			if ((await receivedAtomic(env, row.address_index)) >= row.amount_atomic) {
				await creditPayment(row.address_index, env);
			}
		} catch {
			// Wallet unreachable: try again on the next run.
		}
	}

	if (!recentOnly) {
		await env.DB.prepare("DELETE FROM pending_monero WHERE expires_at < ?").bind(t - LATE_PAYMENT_GRACE_SECS).run();
	}
}
