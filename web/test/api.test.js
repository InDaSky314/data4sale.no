// API tests against a local Worker. Start it first with `npm run dev`, then run `npm test`.
// Uses the local database and the tokens in .dev.vars; never point TEST_URL at the live site.
// The API's own rate limits apply (5 new accounts and 30 sign-ins per minute), so the tests
// share three accounts. Wait a minute between runs.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const BASE = process.env.TEST_URL ?? "http://localhost:8787";
const vars = Object.fromEntries(
	readFileSync(new URL("../.dev.vars", import.meta.url), "utf8")
		.split("\n")
		.map((line) => line.match(/^(\w+)="?(.*?)"?$/))
		.filter(Boolean)
		.map((m) => [m[1], m[2]]),
);
const RELAY_TOKEN = vars.RELAY_TOKENS.split(",")[0];

async function call(method, path, { token, body } = {}) {
	const res = await fetch(BASE + path, {
		method,
		headers: {
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...(body ? { "Content-Type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	const type = res.headers.get("Content-Type") ?? "";
	return { status: res.status, headers: res.headers, data: type.includes("json") ? await res.json() : await res.text() };
}

const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");

async function newAccount() {
	const { status, data } = await call("POST", "/v1/accounts");
	assert.equal(status, 201, "account creation is rate limited: wait a minute and run again");
	return data.account_number;
}

async function voucher(days) {
	const minted = await call("POST", "/admin/v1/vouchers", { token: vars.ADMIN_TOKEN, body: { days, count: 1 } });
	return minted.data.vouchers[0];
}

// Shared accounts: one without paid time, two with.
const unpaid = await newAccount();
const paid = await newAccount();
const other = await newAccount();
for (const account of [paid, other]) {
	await call("POST", "/v1/vouchers/redeem", { token: account, body: { code: await voucher(30) } });
}

test("API responses carry the security headers", async () => {
	const { headers } = await call("GET", "/v1/relays");
	assert.equal(headers.get("Cache-Control"), "no-store");
	assert.match(headers.get("Content-Security-Policy"), /default-src 'none'/);
	assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
});

test("a new account has a 16-digit number and no paid time", async () => {
	assert.match(unpaid, /^\d{16}$/);
	const { data } = await call("GET", "/v1/account", { token: unpaid });
	assert.equal(data.active, false);
});

test("wrong or missing account numbers are refused", async () => {
	assert.equal((await call("GET", "/v1/account")).status, 401);
	assert.equal((await call("GET", "/v1/account", { token: "0000000000000000" })).status, 401);
});

test("devices need paid time", async () => {
	const res = await call("POST", "/v1/devices", { token: unpaid, body: { public_key: newKey() } });
	assert.equal(res.status, 402);
});

test("a voucher works once", async () => {
	const code = await voucher(7);
	const first = await call("POST", "/v1/vouchers/redeem", { token: paid, body: { code } });
	assert.equal(first.status, 200);
	assert.equal(first.data.days_added, 7);
	const again = await call("POST", "/v1/vouchers/redeem", { token: paid, body: { code } });
	assert.equal(again.status, 404);
});

test("admin endpoints refuse a wrong token", async () => {
	const res = await call("POST", "/admin/v1/vouchers", { token: "wrong", body: { days: 30 } });
	assert.equal(res.status, 401);
});

test("devices get a preshared key that only their registration returns", async () => {
	const key = newKey();
	const added = await call("POST", "/v1/devices", { token: paid, body: { public_key: key } });
	assert.equal(added.status, 201);
	assert.equal(Buffer.from(added.data.preshared_key, "base64").length, 32);

	const again = await call("POST", "/v1/devices", { token: paid, body: { public_key: key } });
	assert.equal(again.data.preshared_key, added.data.preshared_key);

	const listed = await call("GET", "/v1/account", { token: paid });
	const device = listed.data.devices.find((d) => d.public_key === key);
	assert.equal(device.has_preshared_key, true);
	assert.equal("preshared_key" in device, false);

	const peers = await call("GET", "/relay/v1/peers", { token: RELAY_TOKEN });
	assert.equal(peers.data.peers.find((p) => p.public_key === key).preshared_key, added.data.preshared_key);
});

test("a key can't be registered to two accounts", async () => {
	const key = newKey();
	await call("POST", "/v1/devices", { token: paid, body: { public_key: key } });
	const res = await call("POST", "/v1/devices", { token: other, body: { public_key: key } });
	assert.equal(res.status, 409);
	assert.equal(res.data.error.code, "key_in_use");
});

test("bad public keys are refused", async () => {
	for (const public_key of ["not-a-key", "A".repeat(44), `${"A".repeat(43)}=`]) {
		const res = await call("POST", "/v1/devices", { token: paid, body: { public_key } });
		assert.equal(res.status, 400, public_key);
	}
});

test("the relay list needs a relay token", async () => {
	assert.equal((await call("GET", "/relay/v1/peers")).status, 401);
	assert.equal((await call("GET", "/relay/v1/peers", { token: "wrong" })).status, 401);
});

test("one vote per account, for a real candidate", async () => {
	const bad = await call("PUT", "/v1/vote", { token: unpaid, body: { location: "nowhere" } });
	assert.equal(bad.status, 400);
	const good = await call("PUT", "/v1/vote", { token: unpaid, body: { location: "md-kiv" } });
	assert.equal(good.status, 200);
	const moved = await call("PUT", "/v1/vote", { token: unpaid, body: { location: "is-rey" } });
	assert.equal(moved.data.location, "is-rey");
});

test("removing a device and deleting an account", async () => {
	const key = newKey();
	await call("POST", "/v1/devices", { token: other, body: { public_key: key } });
	const removed = await call("DELETE", `/v1/devices/${encodeURIComponent(key)}`, { token: other });
	assert.equal(removed.status, 200);
	assert.equal((await call("DELETE", "/v1/account", { token: other })).status, 200);
	assert.equal((await call("GET", "/v1/account", { token: other })).status, 401);
});

test("large request bodies are refused", async () => {
	const res = await call("POST", "/v1/accounts", { body: { padding: "x".repeat(9000) } });
	assert.equal(res.status, 413);
});

test("unknown routes answer 404 as JSON", async () => {
	const res = await call("GET", "/v1/nothing");
	assert.equal(res.status, 404);
	assert.equal(res.data.error.code, "not_found");
});
