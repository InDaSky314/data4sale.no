import { authenticate, createAccount, deleteAccount, deleteExpiredAccounts, getAccount } from "./accounts";
import { registerDevice, removeDevice } from "./devices";
import { error, json } from "./http";
import { checkInvoice, createInvoice, listPlans, sweepInvoices } from "./lightning";
import { castVote, listLocations, removeVote } from "./locations";
import { creditMail, mailInfo } from "./mail";
import { checkXmrPayment, createXmrPayment, listXmrPlans, sweepXmrPayments } from "./monero";
import { listPeers } from "./relay";
import { listRelays } from "./servers";
import { createVouchers, redeemVoucher } from "./vouchers";
import { joinWaitlist, leaveWaitlist, waitlistCount } from "./waitlist";

// Must match the second cron in wrangler.jsonc
const INVOICE_SWEEP_CRON = "*/5 * * * *";
const MAX_BODY_BYTES = 8192;

export default {
	async fetch(request, env): Promise<Response> {
		const url = new URL(request.url);
		const route = `${request.method} ${url.pathname}`;

		const length = Number(request.headers.get("Content-Length") ?? 0);
		if (length > MAX_BODY_BYTES || (request.body && !request.headers.has("Content-Length"))) {
			return error(413, "body_too_large", `Request bodies must be under ${MAX_BODY_BYTES} bytes with a Content-Length.`);
		}

		switch (route) {
			case "GET /health":
				await env.DB.prepare("SELECT 1").first();
				return json({ ok: true });

			case "GET /v1/relays":
				return listRelays();

			case "GET /v1/plans":
				return listPlans(env);

			case "GET /v1/locations":
				return listLocations(env);

			case "GET /v1/mail":
				return mailInfo(env);

			case "GET /v1/monero/plans":
				return listXmrPlans(env);

			case "GET /v1/waitlist":
				return waitlistCount(env);

			case "POST /v1/waitlist":
				return joinWaitlist(request, env);

			case "POST /v1/waitlist/remove":
				return leaveWaitlist(request, env);

			case "POST /v1/accounts":
				return createAccount(request, env);

			case "GET /v1/account": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : getAccount(account, env);
			}

			case "DELETE /v1/account": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : deleteAccount(account, env);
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

			case "PUT /v1/vote": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : castVote(request, account, env);
			}

			case "DELETE /v1/vote": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : removeVote(account, env);
			}

			case "POST /v1/monero/payments": {
				const account = await authenticate(request, env);
				return account instanceof Response ? account : createXmrPayment(request, account, env);
			}

			case "POST /admin/v1/mail":
				return creditMail(request, env);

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

		if (request.method === "GET" && url.pathname.startsWith("/v1/monero/payments/")) {
			const account = await authenticate(request, env);
			if (account instanceof Response) return account;
			return checkXmrPayment(url.pathname.slice("/v1/monero/payments/".length), account, env);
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
			// Credit payments even if the customer closed the page.
			await sweepInvoices(env, true);
			await sweepXmrPayments(env, true);
			return;
		}
		await sweepInvoices(env, false);
		await sweepXmrPayments(env, false);
		await deleteExpiredAccounts(env);
	},
} satisfies ExportedHandler<Env>;
