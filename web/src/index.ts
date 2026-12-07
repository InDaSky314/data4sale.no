import { authenticate, createAccount, deleteExpiredAccounts, getAccount } from "./accounts";
import { registerDevice, removeDevice } from "./devices";
import { error, json } from "./http";
import { checkInvoice, createInvoice, listPlans, sweepInvoices } from "./lightning";
import { listPeers } from "./relay";
import { listRelays } from "./servers";
import { createVouchers, redeemVoucher } from "./vouchers";

// Must match the second cron in wrangler.jsonc
const INVOICE_SWEEP_CRON = "*/5 * * * *";

export default {
	async fetch(request, env): Promise<Response> {
		const url = new URL(request.url);
		const route = `${request.method} ${url.pathname}`;

		switch (route) {
			case "GET /health":
				await env.DB.prepare("SELECT 1").first();
				return json({ ok: true });

			case "GET /v1/relays":
				return listRelays();

			case "GET /v1/plans":
				return listPlans(env);

			case "POST /v1/accounts":
				return createAccount(request, env);

			case "GET /v1/account": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : getAccount(account, env);
			}

			case "POST /v1/devices": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : registerDevice(request, account, env);
			}

			case "POST /v1/vouchers/redeem": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : redeemVoucher(request, account, env);
			}

			case "POST /v1/invoices": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : createInvoice(request, account, env);
			}

			case "POST /admin/v1/vouchers":
				return createVouchers(request, env);

			case "GET /relay/v1/peers":
				return listPeers(request, env);
		}

		if (request.method === "GET" && url.pathname.startsWith("/v1/invoices/")) {
			const account = await authenticate(request, env);
			if (account instanceof Response) return account;
			return checkInvoice(url.pathname.slice("/v1/invoices/".length), account, env);
		}

		if (request.method === "DELETE" && url.pathname.startsWith("/v1/devices/")) {
			const account = await authenticate(request, env);
			if (account instanceof Response) return account;
			return removeDevice(url.pathname.slice("/v1/devices/".length), account, env);
		}

		return error(404, "not_found", `No route for ${route}`);
	},

	async scheduled(controller, env): Promise<void> {
		if (controller.cron === INVOICE_SWEEP_CRON) {
			// Credit Lightning payments even if the customer closed the page.
			await sweepInvoices(env, true);
			return;
		}
		await sweepInvoices(env, false);
		await deleteExpiredAccounts(env);
	},
} satisfies ExportedHandler<Env>;
