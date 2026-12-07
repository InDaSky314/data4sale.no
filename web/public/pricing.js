import { $, api, el } from "./common.js";

function rows(tbody, items) {
	tbody.replaceChildren(
		...items.map((cells) => {
			const tr = document.createElement("tr");
			tr.append(...cells.map((c) => el("td", c)));
			return tr;
		}),
	);
}

function failed(tbody) {
	rows(tbody, [["Prices didn't load. Reload the page to try again.", ""]]);
}

api("/v1/plans")
	.then((d) => rows($("ln-prices"), d.plans.map((p) => [p.label, `${p.amount_sats.toLocaleString("en")} sats`])))
	.catch(() => failed($("ln-prices")));

api("/v1/monero/plans")
	.then((d) => {
		rows($("xmr-prices"), d.plans.map((p) => [p.label, `${p.xmr} XMR`]));
		if (!d.monero_enabled) $("xmr-status").textContent = "Monero payments open at launch.";
	})
	.catch(() => failed($("xmr-prices")));

api("/v1/mail")
	.then((d) => {
		if (d.address) {
			$("mail-address").replaceChildren(...d.address.map((line) => el("p", line)));
		}
		rows($("mail-rates"), d.accepted.map((c) => [`${c.name} (${c.code})`, `${c.per_month} ${c.code}`]));
		$("mail-wall").replaceChildren(
			...(d.seen.length
				? d.seen.map((c) => el("li", `${c.name}, ${c.first_seen}`))
				: [el("li", "Empty so far. Your envelope could be the first.")]),
		);
	})
	.catch(() => failed($("mail-rates")));
