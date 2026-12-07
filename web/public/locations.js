import { $, api, el, locationRow, session, setMsg } from "./common.js";
import { flag } from "./flags.js";

let myVote = null;
let relays = [];

// Must match the bounds map.svg was drawn with.
const MAP = { lon0: -26, lon1: 36, lat0: 44, lat1: 81 };

function pin(place, kind, progress) {
	const p = el("span", "", `pin ${kind}`);
	const left = Math.min(97, Math.max(3, ((place.lon - MAP.lon0) / (MAP.lon1 - MAP.lon0)) * 100));
	const top = Math.min(96, Math.max(3, ((MAP.lat1 - place.lat) / (MAP.lat1 - MAP.lat0)) * 100));
	p.style.left = `${left}%`;
	p.style.top = `${top}%`;
	const fill = el("span", "", "pin-fill");
	fill.style.height = `${Math.min(100, progress * 100)}%`;
	p.append(fill, el("span", place.city, "pin-label"));
	return p;
}

function drawMap(candidates) {
	const img = $("map").querySelector("img");
	$("map").replaceChildren(
		img,
		...candidates.map((c) => pin(c, c.unlocked ? "unlocked" : "candidate", c.votes / c.goal)),
		...relays.map((r) => pin(r, "live", 1)),
	);
}

async function vote(id) {
	try {
		if (id === myVote) {
			await api("/v1/vote", { method: "DELETE" });
			setMsg($("vote-msg"), "Vote removed.", "ok");
		} else {
			await api("/v1/vote", { method: "PUT", body: JSON.stringify({ location: id }) });
			setMsg($("vote-msg"), "Vote saved.", "ok");
		}
		await load();
	} catch (err) {
		setMsg($("vote-msg"), err.message, "error");
	}
}

async function load() {
	const signedIn = Boolean(session.number);
	if (signedIn) {
		myVote = (await api("/v1/account").catch(() => ({}))).vote ?? null;
		$("vote-help").textContent = "You have one vote. Pick a city, or pick it again to take your vote back.";
		$("vote-status").textContent = myVote ? "1 vote cast" : "1 vote left";
	}

	const { candidates } = await api("/v1/locations");
	drawMap(candidates);
	$("candidates").replaceChildren(
		...candidates.map((c) => {
			let action;
			if (signedIn) {
				const mine = c.id === myVote;
				action = el("button", mine ? "Your vote" : "Vote", mine ? "btn btn-sm primary" : "btn btn-sm");
				action.type = "button";
				action.setAttribute("aria-pressed", String(mine));
				action.setAttribute("aria-label", `${mine ? "Remove vote for" : "Vote for"} ${c.city}`);
				action.addEventListener("click", () => vote(c.id));
			}
			return locationRow(c, action);
		}),
	);
}

async function start() {
	relays = (await api("/v1/relays")).relays;
	$("relays").replaceChildren(
		...relays.map((r) => {
			const place = el("td", `${r.city}, ${r.country}`);
			place.prepend(flag(r.country_code));
			const tr = document.createElement("tr");
			tr.append(el("td", r.id, "mono"), place, el("td", r.provider));
			return tr;
		}),
	);
	await load();
}

start().catch(() => setMsg($("vote-msg"), "Locations didn't load. Reload the page to try again.", "error"));
