import { buildWgConf, generateKeypair } from "./wg.js";
import { renderQrToCanvas } from "./qr.js";

const state = {
	accountNumber: sessionStorage.getItem("d4s_account") || "",
	account: null,
	relays: [],
	lastConf: "",
};

const $ = (id) => document.getElementById(id);

function formatAccountNumber(num) {
	return num.replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();
}

function cleanAccountNumber(num) {
	return num.replace(/[\s-]/g, "");
}

function setMsg(el, text, kind = "") {
	el.textContent = text;
	el.className = `msg ${kind}`.trim();
}

function extractError(data, status) {
	if (typeof data?.error?.message === "string") return data.error.message;
	if (typeof data?.message === "string") return data.message;
	if (typeof data?.error === "string") return data.error;
	return `Request failed (HTTP ${status})`;
}

async function api(path, opts = {}) {
	const headers = { ...(opts.headers || {}) };
	if (state.accountNumber && !headers.Authorization) {
		headers.Authorization = `Bearer ${state.accountNumber}`;
	}
	if (opts.body && !headers["Content-Type"]) {
		headers["Content-Type"] = "application/json";
	}
	const res = await fetch(path, { ...opts, headers });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const err = new Error(extractError(data, res.status));
		err.status = res.status;
		throw err;
	}
	return data;
}

function renderAccount() {
	const signedIn = Boolean(state.account && state.accountNumber);
	$("signin-section").classList.toggle("hidden", signedIn);
	$("account-dashboard").classList.toggle("hidden", !signedIn);

	if (!signedIn) {
		$("topbar-status").textContent = "Guest";
		$("account-bar-meta").textContent = "Not signed in";
		return;
	}

	const a = state.account;
	const shortAcct = `Acct ${state.accountNumber.slice(-4)}`;
	$("topbar-status").textContent = shortAcct;
	$("account-bar-meta").textContent = a.active ? "Active" : "No paid time";

	$("acct-display").textContent = formatAccountNumber(state.accountNumber);
	$("acct-badge").innerHTML = a.active
		? '<span class="badge active">ACTIVE</span>'
		: '<span class="badge unpaid">NO PAID TIME</span>';
	$("acct-paid-until").textContent = a.paid_until.replace("T", " ").replace(".000Z", " UTC");
	$("acct-devices-count").textContent = `${a.devices.length} / ${a.max_devices}`;

	$("unpaid-banner").classList.toggle("hidden", a.active);
	$("btn-gen-register").disabled = !a.active;
	$("btn-register-manual").disabled = !a.active;

	const tbody = $("devices-tbody");
	if (a.devices.length === 0) {
		tbody.innerHTML = '<tr><td colspan="3" class="muted">No devices registered.</td></tr>';
		return;
	}

	tbody.replaceChildren();
	for (const d of a.devices) {
		const remove = el("button", "Remove", "btn btn-sm");
		remove.type = "button";
		remove.addEventListener("click", () => handleRemoveDevice(d.public_key));
		const key = el("td", `${d.public_key.slice(0, 16)}...`, "mono");
		key.title = d.public_key;
		const ips = el("td", `${d.ipv4}\n${d.ipv6}`, "mono pre");
		const actions = document.createElement("td");
		actions.append(remove);
		const tr = document.createElement("tr");
		tr.append(key, ips, actions);
		tbody.append(tr);
	}
}

function el(tag, text, className = "") {
	const node = document.createElement(tag);
	node.textContent = text;
	if (className) node.className = className;
	return node;
}

async function loadAccount(number) {
	const cleaned = cleanAccountNumber(number);
	if (!/^\d{16}$/.test(cleaned)) {
		throw new Error("Account number must be 16 digits.");
	}
	state.accountNumber = cleaned;
	const data = await api("/v1/account");
	state.account = data;
	sessionStorage.setItem("d4s_account", cleaned);
	$("account-input").value = formatAccountNumber(cleaned);
	setMsg($("signin-msg"), "");
	renderAccount();
}

$("btn-create-account").addEventListener("click", async () => {
	const btn = $("btn-create-account");
	btn.disabled = true;
	try {
		const data = await api("/v1/accounts", { method: "POST", headers: {} });
		$("new-account-number").textContent = formatAccountNumber(data.account_number);
		$("new-account-box").dataset.raw = data.account_number;
		$("new-account-box").classList.remove("hidden");
	} catch (err) {
		alert(`Could not create account: ${err.message}`);
	} finally {
		btn.disabled = false;
	}
});

$("btn-copy-account").addEventListener("click", async () => {
	const raw = $("new-account-box").dataset.raw || "";
	if (!raw) return;
	await navigator.clipboard.writeText(raw);
	$("btn-copy-account").textContent = "Copied";
	setTimeout(() => ($("btn-copy-account").textContent = "Copy number"), 1500);
});

$("btn-use-account").addEventListener("click", async () => {
	const raw = $("new-account-box").dataset.raw || "";
	if (!raw) return;
	try {
		await loadAccount(raw);
		$("account").scrollIntoView({ behavior: "smooth" });
	} catch (err) {
		setMsg($("signin-msg"), err.message, "error");
	}
});

$("btn-signin").addEventListener("click", async () => {
	try {
		await loadAccount($("account-input").value);
	} catch (err) {
		state.account = null;
		state.accountNumber = "";
		sessionStorage.removeItem("d4s_account");
		renderAccount();
		setMsg($("signin-msg"), err.message, "error");
	}
});

$("account-input").addEventListener("keydown", (e) => {
	if (e.key === "Enter") $("btn-signin").click();
});

$("btn-signout").addEventListener("click", () => {
	stopLnPoll();
	setLnPaymentHash("");
	state.account = null;
	state.accountNumber = "";
	sessionStorage.removeItem("d4s_account");
	$("account-input").value = "";
	$("voucher-input").value = "";
	$("ln-invoice-box").classList.add("hidden");
	$("config-output-box").classList.add("hidden");
	setMsg($("device-msg"), "");
	setMsg($("voucher-msg"), "");
	setMsg($("ln-msg"), "");
	renderAccount();
});

async function handleRedeemVoucher() {
	const msg = $("voucher-msg");
	const code = $("voucher-input").value.trim();
	if (!code) return setMsg(msg, "Enter a 16-character voucher code.", "error");
	const btn = $("btn-redeem-voucher");
	btn.disabled = true;
	setMsg(msg, "Redeeming voucher...");
	try {
		const res = await api("/v1/vouchers/redeem", {
			method: "POST",
			body: JSON.stringify({ code }),
		});
		$("voucher-input").value = "";
		setMsg(msg, `Added ${res.days_added} days. Account is now active.`, "ok");
		await loadAccount(state.accountNumber);
	} catch (err) {
		setMsg(msg, err.message, "error");
	} finally {
		btn.disabled = false;
	}
}

$("btn-redeem-voucher").addEventListener("click", handleRedeemVoucher);
$("voucher-input").addEventListener("keydown", (e) => {
	if (e.key === "Enter") handleRedeemVoucher();
});

/* Bitcoin Lightning top-up */
let lnPollTimer = null;
// The open invoice's payment hash is kept in sessionStorage so a reload can pick it up.
// The server also credits paid invoices on its own every few minutes.
let lnPaymentHash = sessionStorage.getItem("d4s_ln_hash") || "";

function setLnPaymentHash(hash) {
	lnPaymentHash = hash;
	if (hash) sessionStorage.setItem("d4s_ln_hash", hash);
	else sessionStorage.removeItem("d4s_ln_hash");
}

function stopLnPoll() {
	if (lnPollTimer) {
		clearInterval(lnPollTimer);
		lnPollTimer = null;
	}
}

function finishLnInvoice(text, kind) {
	stopLnPoll();
	setLnPaymentHash("");
	$("ln-invoice-box").classList.add("hidden");
	setMsg($("ln-msg"), text, kind);
}

async function pollInvoiceOnce() {
	if (!lnPaymentHash || !state.accountNumber) return;
	try {
		const res = await api(`/v1/invoices/${encodeURIComponent(lnPaymentHash)}`);
		if (res.status === "paid") {
			finishLnInvoice(
				res.days_added ? `Payment confirmed. Added ${res.days_added} days.` : "Payment confirmed.",
				"ok",
			);
			await loadAccount(state.accountNumber);
		} else if (res.status === "expired") {
			finishLnInvoice(
				"Invoice expired. If you already paid it, the time is still added within a few minutes. Otherwise, create a new one.",
				"error",
			);
		}
	} catch (err) {
		if (err.status === 404) {
			// Already credited (for example by the server while this page was closed).
			finishLnInvoice("This invoice is already settled. Your paid time below is up to date.", "ok");
			await loadAccount(state.accountNumber).catch(() => {});
		} else {
			setMsg($("ln-msg"), err.message, "error");
		}
	}
}

async function handleCreateInvoice(planId) {
	const msg = $("ln-msg");
	stopLnPoll();
	setMsg(msg, "Creating Lightning invoice...");
	try {
		const inv = await api("/v1/invoices", {
			method: "POST",
			body: JSON.stringify({ plan: planId }),
		});
		setLnPaymentHash(inv.payment_hash);
		$("ln-bolt11").value = inv.bolt11;
		renderQrToCanvas($("ln-qr-canvas"), inv.bolt11.toUpperCase(), 3);
		$("ln-invoice-box").classList.remove("hidden");
		setMsg(msg, `Scan or copy to pay ${inv.amount_sats} sats for ${inv.days} day(s). Waiting for payment...`);
		lnPollTimer = setInterval(pollInvoiceOnce, 3000);
	} catch (err) {
		$("ln-invoice-box").classList.add("hidden");
		setMsg(msg, err.message, "error");
	}
}

document.querySelectorAll("[data-plan]").forEach((btn) => {
	btn.addEventListener("click", () => handleCreateInvoice(btn.dataset.plan));
});

$("btn-copy-bolt11").addEventListener("click", async () => {
	const val = $("ln-bolt11").value;
	if (!val) return;
	await navigator.clipboard.writeText(val);
	$("btn-copy-bolt11").textContent = "Copied";
	setTimeout(() => ($("btn-copy-bolt11").textContent = "Copy invoice"), 1500);
});

$("btn-check-invoice").addEventListener("click", pollInvoiceOnce);

async function handleGenAndRegister() {
	const msg = $("device-msg");
	setMsg(msg, "Generating a keypair in your browser...");
	try {
		const relay = state.relays[0];
		if (!relay) throw new Error("Server list didn't load. Reload the page and try again.");
		const kp = await generateKeypair();
		const dev = await api("/v1/devices", {
			method: "POST",
			body: JSON.stringify({ public_key: kp.publicKey }),
		});

		const conf = buildWgConf({
			privateKey: kp.privateKey,
			ipv4: dev.ipv4,
			ipv6: dev.ipv6,
			relay,
		});
		state.lastConf = conf;
		$("wg-conf-text").value = conf;
		renderQrToCanvas($("wg-qr-canvas"), conf, 4);
		$("config-output-box").classList.remove("hidden");
		setMsg(msg, `Registered ${dev.ipv4} / ${dev.ipv6}. Private key stays in this browser only.`, "ok");
		await loadAccount(state.accountNumber);
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

async function handleManualRegister() {
	const msg = $("device-msg");
	const key = $("manual-pubkey").value.trim();
	if (!key) return setMsg(msg, "Paste a 44-character WireGuard public key first.", "error");
	try {
		const dev = await api("/v1/devices", {
			method: "POST",
			body: JSON.stringify({ public_key: key }),
		});
		$("manual-pubkey").value = "";
		setMsg(msg, `Registered ${dev.ipv4} / ${dev.ipv6}.`, "ok");
		await loadAccount(state.accountNumber);
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

async function handleRemoveDevice(publicKey) {
	const msg = $("device-msg");
	try {
		await api(`/v1/devices/${encodeURIComponent(publicKey)}`, { method: "DELETE" });
		setMsg(msg, "Device removed. Relay will drop the peer within 60 seconds.", "ok");
		await loadAccount(state.accountNumber);
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

$("btn-gen-register").addEventListener("click", handleGenAndRegister);
$("btn-register-manual").addEventListener("click", handleManualRegister);

$("btn-download-conf").addEventListener("click", () => {
	if (!state.lastConf) return;
	const blob = new Blob([state.lastConf], { type: "text/plain;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = "no-osl-01.conf";
	a.click();
	URL.revokeObjectURL(url);
});

$("btn-copy-conf").addEventListener("click", async () => {
	if (!state.lastConf) return;
	await navigator.clipboard.writeText(state.lastConf);
	$("btn-copy-conf").textContent = "Copied";
	setTimeout(() => ($("btn-copy-conf").textContent = "Copy config"), 1500);
});

async function init() {
	const origin = window.location.origin;
	$("api-examples").textContent = [
		`# 1. Create an anonymous 16-digit account`,
		`curl -s -X POST ${origin}/v1/accounts`,
		``,
		`# 2. Check account status and devices`,
		`curl -s -H "Authorization: Bearer <16_DIGIT_ACCOUNT>" ${origin}/v1/account`,
		``,
		`# 3. Register a WireGuard public key`,
		`curl -s -X POST -H "Authorization: Bearer <16_DIGIT_ACCOUNT>" \\`,
		`  -H "Content-Type: application/json" \\`,
		`  -d '{"public_key":"<44_CHAR_WG_PUBKEY>"}' ${origin}/v1/devices`,
		``,
		`# 4. List live relay nodes`,
		`curl -s ${origin}/v1/relays`,
	].join("\n");

	try {
		const h = await fetch("/health").then((r) => r.json());
		$("api-health").textContent = h.ok ? "API: Online" : "API: Degraded";
	} catch {
		$("api-health").textContent = "API: Offline";
	}

	try {
		const data = await fetch("/v1/relays").then((r) => r.json());
		state.relays = data.relays || [];
		$("nodes-tbody").replaceChildren(
			...state.relays.map((r) => {
				const key = el("td", `${r.public_key.slice(0, 18)}...`, "mono");
				key.title = r.public_key;
				const tr = document.createElement("tr");
				tr.append(
					el("td", r.id, "mono strong"),
					el("td", `${r.city}, ${r.country} (${r.provider})`),
					el("td", r.endpoint, "mono"),
					key,
				);
				return tr;
			}),
		);
	} catch {
		$("nodes-tbody").innerHTML = '<tr><td colspan="4" class="muted">Failed to load nodes.</td></tr>';
	}

	if (state.accountNumber) {
		try {
			await loadAccount(state.accountNumber);
			if (lnPaymentHash) {
				// Reloaded while an invoice was open: check it again.
				setMsg($("ln-msg"), "Checking your last Lightning invoice...");
				await pollInvoiceOnce();
				if (lnPaymentHash) lnPollTimer = setInterval(pollInvoiceOnce, 3000);
			}
		} catch {
			state.accountNumber = "";
			sessionStorage.removeItem("d4s_account");
			renderAccount();
		}
	} else {
		renderAccount();
	}
}

init();
