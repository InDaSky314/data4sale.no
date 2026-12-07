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

export async function copy(button, text) {
	await navigator.clipboard.writeText(text);
	const label = button.textContent;
	button.textContent = "Copied";
	setTimeout(() => (button.textContent = label), 1500);
}

// One row of the segmented progress list used on the home and locations pages.
export function locationRow(c, extra) {
	const li = document.createElement("li");
	const place = el("div", "", "place");
	const name = el("strong", c.city);
	name.prepend(flag(c.country_code));
	place.append(name, el("span", c.country, "small muted"));

	const meter = el("div", "", "meter");
	meter.setAttribute("role", "progressbar");
	meter.setAttribute("aria-label", `${c.city} votes`);
	meter.setAttribute("aria-valuemin", "0");
	meter.setAttribute("aria-valuemax", String(c.goal));
	meter.setAttribute("aria-valuenow", String(Math.min(c.votes, c.goal)));
	const fill = el("span");
	fill.style.width = "0";
	meter.append(fill);
	requestAnimationFrame(() => (fill.style.width = `${Math.min(100, (c.votes / c.goal) * 100)}%`));

	const count = el("div", c.unlocked ? `Unlocked with ${c.votes} votes` : `${c.votes} of ${c.goal} votes`, "count");
	li.append(place, meter, extra || el("span"), count);
	return li;
}
