import { $, api, el, locationRow, session, setMsg } from "./common.js";
import { createGlobe, toWorld } from "./globe.js";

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

const SVG_NS = "http://www.w3.org/2000/svg";
const OSLO = { lat: 59.91, lon: 10.75 }; // the live server, where the globe starts
const canvas = $("globe");
const overlay = $("map-overlay");
let pins = []; // { node, place }
let routes = []; // { paths, from, to }

const globe = createGlobe(canvas, {
	center: OSLO,
	still: matchMedia("(prefers-reduced-motion: reduce)").matches,
	onDraw: placeOverlay,
});
if (!globe.webgl) canvas.classList.add("flat");
// WebP copies of NASA imagery: Blue Marble Next Generation (December 2004) for day and
// Black Marble 2016 for night (visibleearth.nasa.gov), and clouds taken from the
// Scientific Visualization Studio's Earth still (svs.gsfc.nasa.gov/3615).
globe
	.load({ day: "/globe/day.webp", night: "/globe/night.webp", clouds: "/globe/clouds.webp" })
	.then(() => canvas.classList.add("ready"))
	.catch(() => canvas.classList.add("flat"));

function svgEl(tag, attrs = {}) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
	return node;
}

// Pins and routes follow the planet: called after every redraw.
function placeOverlay() {
	const width = canvas.clientWidth;
	overlay.setAttribute("viewBox", `0 0 ${width} ${canvas.clientHeight}`);
	for (const { node, place } of pins) {
		const p = globe.project(place.lat, place.lon);
		node.setAttribute("x", p.x);
		node.setAttribute("y", p.y);
		node.setAttribute("visibility", p.visible ? "visible" : "hidden");
		const west = p.x > width * 0.8;
		const tag = node.querySelector(".node-tag");
		tag.setAttribute("x", west ? -10 : 10);
		tag.setAttribute("text-anchor", west ? "end" : "start");
	}
	for (const { paths, from, to } of routes) {
		const d = arcPath(from, to);
		for (const path of paths) path.setAttribute("d", d);
	}
}

// A great-circle route that lifts off the surface, split where it goes behind the planet.
function arcPath(from, to) {
	const a = toWorld(from.lat, from.lon);
	const b = toWorld(to.lat, to.lon);
	const angle = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
	let d = "";
	let drawing = false;
	for (let i = 0; i <= 40; i++) {
		const t = i / 40;
		const w = a.map((v, k) => (Math.sin((1 - t) * angle) * v + Math.sin(t * angle) * b[k]) / Math.sin(angle));
		const lat = (Math.asin(w[1]) * 180) / Math.PI;
		const lon = (Math.atan2(w[0], w[2]) * 180) / Math.PI;
		const p = globe.project(lat, lon, angle * 0.18 * Math.sin(Math.PI * t));
		if (!p.visible) {
			drawing = false;
			continue;
		}
		d += `${drawing ? "L" : "M"} ${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
		drawing = true;
	}
	return d;
}

function setHud(text) {
	$("map-hud").textContent = text;
}

function defaultHud() {
	const relay = relays[0];
	return relay ? `LIVE · ${relay.city}, ${relay.country} (${relay.endpoint.split(":")[0]})` : "Select a location";
}

function mapNode(place, live) {
	const mine = !live && place.id === myVote;
	const label = live ? `${place.city} · Live` : place.city;
	const details = live
		? defaultHud()
		: `${place.city}, ${place.country} · ${place.votes}/${place.goal} votes${mine ? " · Your vote" : ""}`;
	// placeOverlay moves the marker; it keeps its CSS pixel size.
	const node = svgEl("svg", {
		width: 1,
		height: 1,
		class: `map-node ${live ? "live" : "candidate"}${mine ? " voted" : ""}`,
		tabindex: 0,
		role: "button",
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
	const text = svgEl("text", { y: -10, class: "node-tag" });
	text.textContent = label;
	node.append(text);
	const inspect = () => setHud(details);
	const restore = () => setHud(document.querySelector(".map-node:focus")?.getAttribute("aria-label") || defaultHud());
	node.addEventListener("pointerenter", inspect);
	node.addEventListener("focus", inspect);
	node.addEventListener("pointerleave", restore);
	node.addEventListener("blur", () => setHud(defaultHud()));
	// Every pin turns the globe to its city; candidate pins also cast a vote.
	const select = () => {
		globe.flyTo(place);
		if (live) return;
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
	return node;
}

function drawMap(candidates) {
	// The clouds part around live servers and unlocked cities.
	globe.setClear([...relays, ...candidates.filter((c) => c.unlocked)]);

	const relay = relays.find((r) => r.id === "no-osl-01");
	const lines = svgEl("g", { "aria-hidden": true });
	routes = relay
		? candidates.map((candidate) => {
				const paths = [
					svgEl("path", { class: "arc-base" }),
					svgEl("path", { class: `map-arc${candidate.id === myVote ? " active" : ""}` }),
				];
				lines.append(...paths);
				return { paths, from: relay, to: candidate };
			})
		: [];
	pins = [...candidates.map((c) => ({ place: c, live: false })), ...relays.map((r) => ({ place: r, live: true }))].map(
		({ place, live }) => ({ place, node: mapNode(place, live) }),
	);
	overlay.replaceChildren(lines, ...pins.map((p) => p.node));
	placeOverlay();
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
			const row = locationRow(c, action, flag);
			row.querySelector(".place").addEventListener("click", () => globe.flyTo(c));
			return row;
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
			tr.addEventListener("click", () => globe.flyTo(r));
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
new IntersectionObserver(([entry]) => {
	map.classList.toggle("paused", !entry.isIntersecting);
	globe.run(entry.isIntersecting);
}).observe(map);
motion.addEventListener("change", resetMap);
