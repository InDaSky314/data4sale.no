// Shared helpers for every page.

import { flag } from "./flags.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, text = "", className = "") {
	const node = document.createElement(tag);
	node.textContent = text;
	if (className) node.className = className;
	return node;
}

export function setMsg(node, text, kind = "") {
	node.textContent = text;
	node.className = `msg ${kind}`.trim();
}

export function formatAccountNumber(num) {
	return num.replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();
}

// The account number lives in sessionStorage only, so closing the tab signs you out.
export const session = {
	get number() {
		return sessionStorage.getItem("d4s_account") || "";
	},
	set number(value) {
		if (value) sessionStorage.setItem("d4s_account", value);
		else sessionStorage.clear();
	},
};

export async function api(path, opts = {}) {
	const headers = { ...(opts.headers || {}) };
	if (session.number) headers.Authorization = `Bearer ${session.number}`;
	if (opts.body) headers["Content-Type"] = "application/json";
	const res = await fetch(path, { ...opts, headers });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const err = new Error(data?.error?.message || `Request failed (HTTP ${res.status})`);
		err.status = res.status;
		throw err;
	}
	return data;
}

const copyTimers = new WeakMap();

export async function copy(button, text, source) {
	let state = "copied";
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		state = "selected";
		if (source instanceof HTMLTextAreaElement) {
			source.focus();
			source.select();
		} else {
			const range = document.createRange();
			range.selectNodeContents(source);
			const selection = window.getSelection();
			selection.removeAllRanges();
			selection.addRange(range);
		}
	}
	const feedback = state === "copied" ? "Copied" : "Text selected. Use your browser’s copy command.";
	button.dataset.state = state;
	button.title = feedback;
	let status = document.getElementById("copy-status");
	if (!status) {
		status = el("span", "", "sr-only");
		status.id = "copy-status";
		status.setAttribute("role", "status");
		document.body.append(status);
	}
	status.textContent = feedback;
	clearTimeout(copyTimers.get(button));
	copyTimers.set(button, setTimeout(() => {
		delete button.dataset.state;
		button.title = button.getAttribute("aria-label");
	}, 1800));
}

// One row of the segmented progress list used on the home and locations pages.
export function locationRow(c, extra, makeFlag = flag) {
	const li = document.createElement("li");
	const place = el("div", "", "place");
	const name = el("strong", `${c.city}, ${c.country}`);
	name.prepend(makeFlag(c.country_code));
	place.append(name);

	const meter = el("progress", "", "meter");
	meter.max = c.goal;
	meter.value = Math.min(c.votes, c.goal);
	meter.setAttribute("aria-label", `${c.city} votes`);

	const count = el("div", c.unlocked ? `Unlocked with ${c.votes} votes` : `${c.votes} of ${c.goal} votes`, "count");
	li.append(place, meter, count);
	if (extra) li.append(extra);
	return li;
}
