// Small pixel-style flags for the home page, drawn on a 16 by 12 grid. Each is a list of
// [colour, x, y, width, height]. Add one here when a new country gets a server or candidate.

const NORDIC = (bg, outer, inner) => [
	[bg, 0, 0, 16, 12],
	[outer, 4, 0, 4, 12],
	[outer, 0, 4, 16, 4],
	...(inner ? [[inner, 5, 0, 2, 12], [inner, 0, 5, 16, 2]] : []),
];

const VERTICAL = (a, b, c) => [
	[a, 0, 0, 5, 12],
	[b, 5, 0, 6, 12],
	[c, 11, 0, 5, 12],
];

const FLAGS = {
	NO: NORDIC("#ba0c2f", "#ffffff", "#00205b"),
	IS: NORDIC("#02529c", "#ffffff", "#dc1e35"),
	CH: [["#da291c", 0, 0, 16, 12], ["#ffffff", 7, 2, 2, 8], ["#ffffff", 4, 5, 8, 2]],
	MD: [
		...VERTICAL("#0046ae", "#ffd200", "#cc092f"),
		["#8b5a2b", 7, 2, 2, 1], // eagle head
		["#8b5a2b", 6, 3, 1, 5], // wings
		["#8b5a2b", 9, 3, 1, 5],
		["#cc092f", 7, 4, 2, 2], // shield
		["#0046ae", 7, 6, 2, 2],
		["#8b5a2b", 7, 8, 2, 1], // tail
	],
};

const NS = "http://www.w3.org/2000/svg";

export function flag(code) {
	const svg = document.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 16 12");
	svg.setAttribute("class", "flag");
	svg.setAttribute("aria-hidden", "true");
	for (const [fill, x, y, width, height] of FLAGS[code] || [["#848284", 0, 0, 16, 12]]) {
		const rect = document.createElementNS(NS, "rect");
		for (const [k, v] of Object.entries({ fill, x, y, width, height })) rect.setAttribute(k, String(v));
		svg.append(rect);
	}
	return svg;
}
