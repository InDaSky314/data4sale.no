import { $, api, locationRow } from "./common.js";

async function showTopLocations() {
	try {
		const { candidates } = await api("/v1/locations");
		const top = [...candidates].sort((a, b) => b.votes / b.goal - a.votes / a.goal).slice(0, 3);
		$("top-locations").replaceChildren(...top.map((c) => locationRow(c)));
	} catch {
		$("top-locations").replaceChildren();
	}
}

showTopLocations();
