import { $, api, el, locationRow, session, setMsg } from "./common.js";
import { flag } from "./flags.js";

let myVote = null;
let relays = [];
let lastCandidates = [];

// Matches map.svg Natural Earth equirectangular bounds (780 x 930)
const MAP = { w: 780, h: 930, lon0: -26, lon1: 36, lat0: 44, lat1: 81 };
const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
	return node;
}

function project(lat, lon) {
	const x = Math.min(MAP.w - 28, Math.max(28, ((lon - MAP.lon0) / (MAP.lon1 - MAP.lon0)) * MAP.w));
	const y = Math.min(MAP.h - 28, Math.max(28, ((MAP.lat1 - lat) / (MAP.lat1 - MAP.lat0)) * MAP.h));
	return { x, y };
}

function setHud(text) {
	const hud = $("map-hud");
	if (hud) hud.textContent = text;
}

function defaultHud() {
	if (relays[0]) {
		return `LIVE · ${relays[0].city}, ${relays[0].country} (${relays[0].id}.nodata4sale.net)`;
	}
	return "Hover or click a node on the map";
}

function drawMap(candidates) {
	const svg = $("map-overlay");
	if (!svg) return;
	svg.replaceChildren();

	// Subtle tactical lat/lon gridlines
	const grid = svgEl("g", { class: "map-grid" });
	for (let x = 130; x < MAP.w; x += 130) {
		grid.append(svgEl("line", { x1: x, y1: 0, x2: x, y2: MAP.h }));
	}
	for (let y = 155; y < MAP.h; y += 155) {
		grid.append(svgEl("line", { x1: 0, y1: y, x2: MAP.w, y2: y }));
	}
	svg.append(grid);

	// Curved network arcs from live Oslo to each candidate unlock
	const hub = relays[0] ? project(relays[0].lat, relays[0].lon) : null;
	if (hub) {
		const arcs = svgEl("g", { class: "map-arcs" });
		for (const c of candidates) {
			const pt = project(c.lat, c.lon);
			const mx = (hub.x + pt.x) / 2;
			const my = (hub.y + pt.y) / 2 - Math.hypot(pt.x - hub.x, pt.y - hub.y) * 0.16;
			const isMine = c.id === myVote;
			arcs.append(
				svgEl("path", {
					d: `M ${hub.x.toFixed(1)} ${hub.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`,
					class: isMine ? "map-arc active" : "map-arc",
				}),
			);
		}
		svg.append(arcs);
	}

	// Candidate nodes with circular progress ring
	for (const c of candidates) {
		const { x, y } = project(c.lat, c.lon);
		const pct = Math.min(1, c.votes / c.goal);
		const r = 16;
		const circ = 2 * Math.PI * r;
		const isMine = c.id === myVote;

		const g = svgEl("g", {
			class: `map-node candidate${isMine ? " voted" : ""}${c.unlocked ? " unlocked" : ""}`,
			tabindex: "0",
			role: "button",
			"aria-label": `${c.city}, ${c.country}: ${c.votes} of ${c.goal} votes`,
		});

		g.append(svgEl("circle", { cx: x, cy: y, r: r + 5, class: "node-halo" }));
		g.append(svgEl("circle", { cx: x, cy: y, r, class: "node-track" }));
		g.append(
			svgEl("circle", {
				cx: x,
				cy: y,
				r,
				class: "node-progress",
				"stroke-dasharray": circ.toFixed(2),
				"stroke-dashoffset": (circ * (1 - pct)).toFixed(2),
				transform: `rotate(-90 ${x} ${y})`,
			}),
		);
		g.append(svgEl("circle", { cx: x, cy: y, r: 6, class: "node-core" }));

		// Label pill
		const labelText = c.city.toUpperCase();
		const labelW = labelText.length * 10.5 + 18;
		const lx = x > MAP.w - 150 ? x - labelW - 22 : x + 22;
		const ly = y - 13;
		g.append(svgEl("rect", { x: lx, y: ly, width: labelW, height: 26, rx: 3, class: "node-tag-bg" }));
		const txt = svgEl("text", { x: lx + 9, y: ly + 18, class: "node-tag" });
		txt.textContent = labelText;
		g.append(txt);

		const hudText = `${c.city}, ${c.country} · ${c.votes}/${c.goal} votes${isMine ? " · Your vote" : ""}`;
		g.addEventListener("mouseenter", () => setHud(hudText));
		g.addEventListener("focus", () => setHud(hudText));
		g.addEventListener("mouseleave", () => setHud(defaultHud()));
		g.addEventListener("blur", () => setHud(defaultHud()));
		g.addEventListener("click", () => {
			if (!session.number) {
				setMsg($("vote-msg"), "Sign in on the Account page first to cast your vote.", "error");
				return;
			}
			vote(c.id);
		});
		g.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				g.dispatchEvent(new Event("click"));
			}
		});

		svg.append(g);
	}

	// Live relay node (Oslo) with pulsing radar ring
	for (const r of relays) {
		const { x, y } = project(r.lat, r.lon);
		const g = svgEl("g", { class: "map-node live", tabindex: "0" });
		g.append(svgEl("circle", { cx: x, cy: y, r: 22, class: "live-pulse" }));
		g.append(svgEl("circle", { cx: x, cy: y, r: 12, class: "live-ring" }));
		g.append(svgEl("circle", { cx: x, cy: y, r: 6.5, class: "live-core" }));

		const labelText = `${r.city.toUpperCase()} · LIVE`;
		const labelW = labelText.length * 10.5 + 18;
		const lx = x + 20;
		const ly = y - 14;
		g.append(svgEl("rect", { x: lx, y: ly, width: labelW, height: 28, rx: 3, class: "node-tag-bg live" }));
		const txt = svgEl("text", { x: lx + 9, y: ly + 19, class: "node-tag live" });
		txt.textContent = labelText;
		g.append(txt);

		const hudText = `LIVE · ${r.city}, ${r.country} · ${r.endpoint}`;
		g.addEventListener("mouseenter", () => setHud(hudText));
		g.addEventListener("focus", () => setHud(hudText));
		g.addEventListener("mouseleave", () => setHud(defaultHud()));
		svg.append(g);
	}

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
	lastCandidates = candidates;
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

// Mouse-reactive parallax tilt + luminous cursor spotlight (neverjustabuilding.org inspired)
(() => {
	const mapEl = $("map");
	const stage = $("map-stage");
	const glow = $("map-glow");
	if (!mapEl || !stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

	let targetX = 0;
	let targetY = 0;
	let curX = 0;
	let curY = 0;
	let raf = 0;

	function animate() {
		curX += (targetX - curX) * 0.1;
		curY += (targetY - curY) * 0.1;
		const rx = (-curY * 6).toFixed(2);
		const ry = (curX * 7).toFixed(2);
		const tx = (-curX * 10).toFixed(2);
		const ty = (-curY * 10).toFixed(2);
		stage.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(${tx}px, ${ty}px, 0) scale(1.03)`;
		if (Math.abs(targetX - curX) > 0.002 || Math.abs(targetY - curY) > 0.002) {
			raf = requestAnimationFrame(animate);
		} else {
			raf = 0;
		}
	}

	mapEl.addEventListener("pointermove", (e) => {
		const rect = mapEl.getBoundingClientRect();
		const nx = (e.clientX - rect.left) / rect.width;
		const ny = (e.clientY - rect.top) / rect.height;
		targetX = (nx - 0.5) * 2;
		targetY = (ny - 0.5) * 2;
		if (glow) {
			glow.style.opacity = "1";
			glow.style.background = `radial-gradient(240px circle at ${(nx * 100).toFixed(1)}% ${(ny * 100).toFixed(1)}%, rgb(165 180 252 / 0.22), transparent 70%)`;
		}
		if (!raf) raf = requestAnimationFrame(animate);
	});

	mapEl.addEventListener("pointerleave", () => {
		targetX = 0;
		targetY = 0;
		if (glow) glow.style.opacity = "0";
		if (!raf) raf = requestAnimationFrame(animate);
	});
})();
