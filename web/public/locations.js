import { $, api, el, locationRow, session, setMsg } from "./common.js";

// Real flags from flag-icons (MIT, see /flags/LICENSE). `npm run flags` copies them in.
function flag(code) {
	const img = document.createElement("img");
	img.src = `/flags/${code.toLowerCase()}.svg`;
	img.className = "flag flag-real";
	img.alt = "";
	return img;
}

let myVote = null;
let relays = [];

// NASA Black Marble 2016 color, 13500 × 6750 global plate carrée raster.
// Source pixel edges [5550, 750] to [8250, 1800], resampled to 1800 × 960.
// https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/
const MAP = { width: 1800, height: 960, west: -32, east: 40, south: 42, north: 70 };
const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
	return node;
}

function project({ lat, lon }) {
	return {
		x: ((lon - MAP.west) / (MAP.east - MAP.west)) * MAP.width,
		y: ((MAP.north - lat) / (MAP.north - MAP.south)) * MAP.height,
	};
}

function setHud(text) {
	$("map-hud").textContent = text;
}

function defaultHud() {
	const relay = relays[0];
	return relay ? `LIVE · ${relay.city}, ${relay.country} (${relay.endpoint.split(":")[0]})` : "Select a location";
}

function mapNode(place, live) {
	const { x, y } = project(place);
	const mine = !live && place.id === myVote;
	const label = live ? `${place.city} · Live` : place.city;
	const details = live
		? defaultHud()
		: `${place.city}, ${place.country} · ${place.votes}/${place.goal} votes${mine ? " · Your vote" : ""}`;
	// Percentage anchors follow the raster. The marker and label keep their CSS pixel size.
	const node = svgEl("svg", {
		x: `${(100 * x) / MAP.width}%`,
		y: `${(100 * y) / MAP.height}%`,
		width: 1,
		height: 1,
		class: `map-node ${live ? "live" : "candidate"}${mine ? " voted" : ""}`,
		tabindex: 0,
		role: live ? "img" : "button",
		"aria-label": details,
	});
	node.append(svgEl("circle", { r: 16, class: "hit-area" }));
	if (live) node.append(svgEl("circle", { r: 9, class: "live-pulse" }));
	node.append(svgEl("circle", { r: 7, class: "node-ring" }));
	if (!live) {
		node.setAttribute("aria-pressed", String(mine));
		const fraction = Math.min(1, place.votes / place.goal);
		node.append(
			svgEl("circle", {
				r: 7,
				class: "node-progress",
				pathLength: 1,
				"stroke-dasharray": `${fraction} 1`,
				transform: "rotate(-90)",
			}),
		);
	}
	node.append(svgEl("circle", { r: 2.75, class: "node-core" }));
	const westLabel = x > MAP.width * 0.8;
	const text = svgEl("text", {
		x: westLabel ? -10 : 10,
		y: -10,
		"text-anchor": westLabel ? "end" : "start",
		class: "node-tag",
	});
	text.textContent = label;
	node.append(text);
	const inspect = () => setHud(details);
	const restore = () => setHud(document.querySelector(".map-node:focus")?.getAttribute("aria-label") || defaultHud());
	node.addEventListener("pointerenter", inspect);
	node.addEventListener("focus", inspect);
	node.addEventListener("pointerleave", restore);
	node.addEventListener("blur", () => setHud(defaultHud()));
	if (!live) {
		const select = () => {
			if (session.number) return vote(place.id);
			setHud("Sign in on the Account page first to cast your vote.");
			setMsg($("vote-msg"), "Sign in on the Account page first to cast your vote.", "error");
		};
		node.addEventListener("click", select);
		node.addEventListener("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				select();
			}
		});
	}
	return node;
}

function drawMap(candidates) {
	const svg = $("map-overlay");
	const routes = svgEl("svg", {
		width: "100%",
		height: "100%",
		viewBox: `0 0 ${MAP.width} ${MAP.height}`,
		"aria-hidden": true,
	});
	// Fog everywhere except around live servers and unlocked cities.
	const hole = svgEl("radialGradient", { id: "fog-hole" });
	hole.append(
		svgEl("stop", { offset: 0.35, "stop-color": "black" }),
		svgEl("stop", { offset: 1, "stop-color": "black", "stop-opacity": 0 }),
	);
	const mask = svgEl("mask", { id: "fog-clear" });
	mask.append(svgEl("rect", { width: MAP.width, height: MAP.height, fill: "white" }));
	for (const place of [...relays, ...candidates.filter((c) => c.unlocked)]) {
		const { x, y } = project(place);
		mask.append(svgEl("circle", { cx: x, cy: y, r: 300, fill: "url(#fog-hole)" }));
	}
	$("map-fog").replaceChildren(
		hole,
		mask,
		svgEl("rect", { width: MAP.width, height: MAP.height, mask: "url(#fog-clear)" }),
	);

	const relay = relays.find((r) => r.id === "no-osl-01");
	if (relay) {
		const hub = project(relay);
		for (const candidate of candidates) {
			const pt = project(candidate);
			const bend = Math.hypot(pt.x - hub.x, pt.y - hub.y) * 0.19;
			const d = `M ${hub.x} ${hub.y} Q ${(hub.x + pt.x) / 2 + bend / 2} ${(hub.y + pt.y) / 2 - bend} ${pt.x} ${pt.y}`;
			routes.append(
				svgEl("path", { d, class: "arc-base" }),
				svgEl("path", {
					d,
					class: `map-arc${candidate.id === myVote ? " active" : ""}`,
				}),
			);
		}
	}
	svg.replaceChildren(routes, ...candidates.map((c) => mapNode(c, false)), ...relays.map((r) => mapNode(r, true)));
	setHud(defaultHud());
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
		$("vote-help").textContent = "You have one vote. Pick a city below or click a node on the map.";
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
			return locationRow(c, action, flag);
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

// Keep all motion on the geographic surface. The HUD and pointer coordinates stay flat.
const map = $("map");
const stage = $("map-stage");
const glow = $("map-glow");
const motion = matchMedia("(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)");
let tilt;
let frame = 0;
let pointer;

function moveMap() {
	frame = 0;
	const rect = map.getBoundingClientRect();
	const x = pointer.clientX - rect.left;
	const y = pointer.clientY - rect.top;
	glow.setAttribute("cx", x);
	glow.setAttribute("cy", y);
	const rx = (0.5 - y / rect.height) * 3;
	const ry = (x / rect.width - 0.5) * 3;
	tiltTo(`perspective(1200px) rotateX(${rx}deg) rotateY(${ry}deg) scale(1.025)`);
}

function tiltTo(transform) {
	const from = getComputedStyle(stage).transform;
	tilt?.cancel();
	tilt = stage.animate([{ transform: from }, { transform }], {
		duration: 220,
		easing: "ease-out",
		fill: "forwards",
	});
}

function resetMap() {
	cancelAnimationFrame(frame);
	frame = 0;
	map.classList.remove("exploring");
	if (tilt && motion.matches) tiltTo("none");
	else tilt?.cancel();
}

map.addEventListener("pointermove", (event) => {
	if (!motion.matches || event.pointerType !== "mouse") return;
	pointer = event;
	map.classList.add("exploring");
	if (!frame) frame = requestAnimationFrame(moveMap);
});
map.addEventListener("pointerleave", resetMap);
new IntersectionObserver(([entry]) => map.classList.toggle("paused", !entry.isIntersecting)).observe(map);
motion.addEventListener("change", resetMap);
