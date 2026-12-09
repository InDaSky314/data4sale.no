import { $, api, copy, el, formatAccountNumber, session, setMsg } from "./common.js";
import { renderQrToCanvas } from "./qr.js";
import { buildWgConf, generateKeypair } from "./wg.js";

let account = null;
let relays = [];
let lastConf = "";

/* Signing in and out */

function render() {
	const signedIn = Boolean(account);
	$("signin").classList.toggle("hidden", signedIn);
	$("dashboard").classList.toggle("hidden", !signedIn);
	if (!signedIn) return;

	$("acct-short").textContent = `ending ${session.number.slice(-4)}`;
	$("acct-display").textContent = formatAccountNumber(session.number);
	$("acct-badge").replaceChildren(
		account.active ? el("span", "Active", "badge active") : el("span", "No time left", "badge unpaid"),
	);
	$("acct-paid-until").textContent = account.active
		? new Date(account.paid_until).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" })
		: "Add time to start";
	$("acct-devices-count").textContent = `${account.devices.length} of ${account.max_devices}`;
	$("btn-gen-register").disabled = !account.active;
	$("btn-register-manual").disabled = !account.active;
	if (!account.active) setMsg($("device-msg"), "Add time above before adding devices.");

	const tbody = $("devices-tbody");
	if (account.devices.length === 0) {
		const td = el("td", "No devices yet.", "muted");
		td.colSpan = 3;
		tbody.replaceChildren(el("tr"));
		tbody.firstChild.append(td);
		return;
	}
	$("pq-notice").classList.toggle("hidden", account.devices.every((d) => d.has_preshared_key));
	tbody.replaceChildren(
		...account.devices.map((d) => {
			const remove = el("button", "Remove", "btn btn-sm");
			remove.type = "button";
			remove.addEventListener("click", () => removeDevice(d.public_key));
			const key = el("td", `${d.public_key.slice(0, 16)}…`, "mono");
			key.title = d.public_key;
			const actions = el("td", "", "device-actions");
			if (!d.has_preshared_key) {
				key.append(el("span", "No post-quantum key", "small muted key-note"));
				const upgrade = el("button", "Upgrade", "btn btn-sm primary");
				upgrade.type = "button";
				upgrade.disabled = !account.active;
				upgrade.addEventListener("click", () => upgradeDevice(d.public_key));
				actions.append(upgrade);
			}
			actions.append(remove);
			const tr = el("tr");
			tr.append(key, el("td", `${d.ipv4}\n${d.ipv6}`, "mono pre"), actions);
			return tr;
		}),
	);
}

async function refresh() {
	account = await api("/v1/account");
	render();
}

async function signIn(number) {
	const clean = number.replace(/[\s-]/g, "");
	if (!/^\d{16}$/.test(clean)) throw new Error("An account number has 16 digits.");
	session.number = clean;
	try {
		await refresh();
	} catch (err) {
		session.number = "";
		throw err;
	}
}

function signOut() {
	stopPolling();
	session.number = "";
	account = null;
	location.reload();
}

$("btn-signin").addEventListener("click", () =>
	signIn($("account-input").value).catch((err) => setMsg($("signin-msg"), err.message, "error")),
);
$("account-input").addEventListener("keydown", (e) => {
	if (e.key === "Enter") $("btn-signin").click();
});
$("btn-signout").addEventListener("click", signOut);

$("btn-create-account").addEventListener("click", async () => {
	const button = $("btn-create-account");
	button.disabled = true;
	try {
		const data = await api("/v1/accounts", { method: "POST" });
		$("new-account-number").textContent = formatAccountNumber(data.account_number);
		$("new-account-box").dataset.raw = data.account_number;
		$("new-account-box").classList.remove("hidden");
		button.classList.add("hidden");
	} catch (err) {
		setMsg($("signin-msg"), err.message, "error");
		button.disabled = false;
	}
});

$("btn-copy-account").addEventListener("click", (e) => copy(e.currentTarget, $("new-account-box").dataset.raw, $("new-account-number")));
$("btn-use-account").addEventListener("click", () =>
	signIn($("new-account-box").dataset.raw).catch((err) => setMsg($("signin-msg"), err.message, "error")),
);

$("btn-delete-account").addEventListener("click", async () => {
	const ok = confirm("Delete this account, its devices and any remaining time? This can't be undone.");
	if (!ok) return;
	try {
		await api("/v1/account", { method: "DELETE" });
		signOut();
	} catch (err) {
		alert(err.message);
	}
});

/* Payment tabs */

const tabs = [...document.querySelectorAll('[role="tab"]')];
for (const tab of tabs) {
	tab.addEventListener("click", () => {
		for (const t of tabs) {
			const on = t === tab;
			t.setAttribute("aria-selected", String(on));
			$(t.getAttribute("aria-controls")).classList.toggle("hidden", !on);
		}
	});
}

/* Polling for Lightning and Monero payments. The server also credits them on its own. */

let pollTimer = null;

function stopPolling() {
	clearInterval(pollTimer);
	pollTimer = null;
}

function startPolling(check) {
	stopPolling();
	pollTimer = setInterval(check, 4000);
}

async function paid(msg, box, key, days) {
	stopPolling();
	sessionStorage.removeItem(key);
	box.classList.add("hidden");
	setMsg(msg, days ? `Payment received. Added ${days} days.` : "Payment received.", "ok");
	await refresh();
}

/* Lightning */

async function checkInvoice() {
	const hash = sessionStorage.getItem("d4s_ln_hash");
	if (!hash) return;
	const msg = $("ln-msg");
	try {
		const res = await api(`/v1/invoices/${encodeURIComponent(hash)}`);
		if (res.status === "paid") await paid(msg, $("ln-invoice-box"), "d4s_ln_hash", res.days_added);
		if (res.status === "expired") {
			stopPolling();
			sessionStorage.removeItem("d4s_ln_hash");
			$("ln-invoice-box").classList.add("hidden");
			setMsg(msg, "The invoice expired. If you paid it, the time is still added within a few minutes.", "error");
		}
	} catch (err) {
		if (err.status === 404) await paid(msg, $("ln-invoice-box"), "d4s_ln_hash", 0);
		else setMsg(msg, err.message, "error");
	}
}

async function createInvoice(plan) {
	const msg = $("ln-msg");
	setMsg(msg, "Creating an invoice…");
	try {
		const inv = await api("/v1/invoices", { method: "POST", body: JSON.stringify({ plan: plan.id }) });
		sessionStorage.setItem("d4s_ln_hash", inv.payment_hash);
		$("ln-bolt11").value = inv.bolt11;
		renderQrToCanvas($("ln-qr-canvas"), inv.bolt11.toUpperCase(), 3);
		$("ln-invoice-box").classList.remove("hidden");
		setMsg(msg, `Pay ${inv.amount_sats.toLocaleString("en")} sats for ${plan.label}. This page updates when it's paid.`);
		startPolling(checkInvoice);
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

$("btn-copy-bolt11").addEventListener("click", (e) => copy(e.currentTarget, $("ln-bolt11").value, $("ln-bolt11")));
$("btn-check-invoice").addEventListener("click", checkInvoice);

/* Monero */

async function checkXmr() {
	const id = sessionStorage.getItem("d4s_xmr_id");
	if (!id) return;
	const msg = $("xmr-msg");
	try {
		const res = await api(`/v1/monero/payments/${id}`);
		if (res.status === "paid") await paid(msg, $("xmr-box"), "d4s_xmr_id", res.days_added);
		if (res.status === "partial") setMsg(msg, "Part of the amount has arrived. Send the rest to the same address.");
		if (res.status === "expired") {
			stopPolling();
			sessionStorage.removeItem("d4s_xmr_id");
			$("xmr-box").classList.add("hidden");
			setMsg(msg, "This address expired. If you paid, the time is still added within a few minutes.", "error");
		}
	} catch (err) {
		if (err.status === 404) await paid(msg, $("xmr-box"), "d4s_xmr_id", 0);
		else setMsg(msg, err.message, "error");
	}
}

async function createXmr(plan) {
	const msg = $("xmr-msg");
	setMsg(msg, "Creating an address…");
	try {
		const p = await api("/v1/monero/payments", { method: "POST", body: JSON.stringify({ plan: plan.id }) });
		sessionStorage.setItem("d4s_xmr_id", String(p.id));
		$("xmr-amount").textContent = p.amount_xmr;
		$("xmr-address").value = p.address;
		renderQrToCanvas($("xmr-qr-canvas"), `monero:${p.address}?tx_amount=${p.amount_xmr}`, 3);
		$("xmr-box").classList.remove("hidden");
		setMsg(msg, "Waiting for the payment. It shows up after one confirmation, usually a few minutes.");
		startPolling(checkXmr);
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

$("btn-copy-xmr").addEventListener("click", (e) => copy(e.currentTarget, $("xmr-address").value, $("xmr-address")));
$("btn-check-xmr").addEventListener("click", checkXmr);

function planButtons(container, plans, label, onClick) {
	container.replaceChildren(
		...plans.map((plan) => {
			const b = el("button", `${plan.label}: ${label(plan)}`, "btn");
			b.type = "button";
			b.addEventListener("click", () => onClick(plan));
			return b;
		}),
	);
}

/* Vouchers */

async function redeem() {
	const msg = $("voucher-msg");
	try {
		const res = await api("/v1/vouchers/redeem", {
			method: "POST",
			body: JSON.stringify({ code: $("voucher-input").value }),
		});
		$("voucher-input").value = "";
		setMsg(msg, `Added ${res.days_added} days.`, "ok");
		await refresh();
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

$("btn-redeem-voucher").addEventListener("click", redeem);
$("voucher-input").addEventListener("keydown", (e) => {
	if (e.key === "Enter") redeem();
});

/* Devices */

async function addDevice() {
	const msg = $("device-msg");
	const relay = relays[0];
	if (!relay) return setMsg(msg, "The server list didn't load. Reload the page and try again.", "error");
	setMsg(msg, "Making a key in your browser…");
	try {
		const kp = await generateKeypair();
		const dev = await api("/v1/devices", { method: "POST", body: JSON.stringify({ public_key: kp.publicKey }) });
		lastConf = buildWgConf({ privateKey: kp.privateKey, ipv4: dev.ipv4, ipv6: dev.ipv6, presharedKey: dev.preshared_key, relay });
		$("wg-conf-text").value = lastConf;
		renderQrToCanvas($("wg-qr-canvas"), lastConf, 4);
		$("config-output-box").classList.remove("hidden");
		setMsg(msg, "Device added. It reaches the server within a minute.", "ok");
		await refresh();
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

async function addOwnKey() {
	const msg = $("device-msg");
	try {
		const dev = await api("/v1/devices", {
			method: "POST",
			body: JSON.stringify({ public_key: $("manual-pubkey").value.trim() }),
		});
		$("manual-pubkey").value = "";
		const psk = dev.preshared_key ? ` Add this line under [Peer] in your config: PresharedKey = ${dev.preshared_key}` : "";
		setMsg(msg, `Key registered. Tunnel addresses: ${dev.ipv4} and ${dev.ipv6}.${psk}`, "ok");
		await refresh();
	} catch (err) {
		setMsg(msg, err.message, "error");
	}
}

// Swaps an older device for a new one with a preshared key. Removing first keeps the device count in limits.
async function upgradeDevice(publicKey) {
	try {
		await api(`/v1/devices/${encodeURIComponent(publicKey)}`, { method: "DELETE" });
	} catch (err) {
		return setMsg($("device-msg"), err.message, "error");
	}
	lastConf = "";
	await addDevice();
	if (lastConf.includes("PresharedKey")) {
		setMsg($("device-msg"), "Device upgraded. Import the new config below on that device; the old one stops working within a minute.", "ok");
	}
}

async function removeDevice(publicKey) {
	try {
		await api(`/v1/devices/${encodeURIComponent(publicKey)}`, { method: "DELETE" });
		setMsg($("device-msg"), "Device removed. The server drops it within a minute.", "ok");
		await refresh();
	} catch (err) {
		setMsg($("device-msg"), err.message, "error");
	}
}

$("btn-gen-register").addEventListener("click", addDevice);
$("btn-register-manual").addEventListener("click", addOwnKey);

$("btn-download-conf").addEventListener("click", () => {
	const url = URL.createObjectURL(new Blob([lastConf], { type: "text/plain" }));
	const a = el("a");
	a.href = url;
	a.download = "no-osl-01.conf";
	a.click();
	URL.revokeObjectURL(url);
});
$("btn-copy-conf").addEventListener("click", (e) => copy(e.currentTarget, lastConf, $("wg-conf-text")));

/* Start */

async function init() {
	api("/v1/relays")
		.then((d) => (relays = d.relays))
		.catch(() => {});
	api("/v1/plans")
		.then((d) => planButtons($("ln-plans"), d.plans, (p) => `${p.amount_sats.toLocaleString("en")} sats`, createInvoice))
		.catch(() => {});
	api("/v1/monero/plans")
		.then((d) => {
			if (d.monero_enabled) planButtons($("xmr-plans"), d.plans, (p) => `${p.xmr} XMR`, createXmr);
		})
		.catch(() => {});

	if (!session.number) return render();
	try {
		await refresh();
		if (sessionStorage.getItem("d4s_ln_hash")) {
			await checkInvoice();
			if (sessionStorage.getItem("d4s_ln_hash")) startPolling(checkInvoice);
		} else if (sessionStorage.getItem("d4s_xmr_id")) {
			await checkXmr();
			if (sessionStorage.getItem("d4s_xmr_id")) startPolling(checkXmr);
		}
	} catch {
		session.number = "";
		render();
	}
}

init();
