import type { Account } from "./accounts";
import { error, json } from "./http";

// Candidate server locations (lat/lon for the map). When one reaches its goal we commit to opening it.
// Edit this list to add or retire candidates; votes for a removed id are ignored.
const CANDIDATES = [
	{ id: "md-kiv", city: "Chișinău", country: "Moldova", country_code: "MD", lat: 47.01, lon: 28.86, goal: 50 },
	{ id: "ch-zrh", city: "Zürich", country: "Switzerland", country_code: "CH", lat: 47.37, lon: 8.54, goal: 150 },
	{ id: "is-rey", city: "Reykjavík", country: "Iceland", country_code: "IS", lat: 64.15, lon: -21.94, goal: 150 },
];

export async function listLocations(env: Env): Promise<Response> {
	const { results } = await env.DB.prepare("SELECT location, COUNT(*) AS n FROM votes GROUP BY location").all<{
		location: string;
		n: number;
	}>();
	const counts = new Map(results.map((r) => [r.location, r.n]));

	return json({
		candidates: CANDIDATES.map((c) => {
			const votes = counts.get(c.id) ?? 0;
			return { ...c, votes, unlocked: votes >= c.goal };
		}),
	});
}

// One vote per account. Voting again moves the vote.
export async function castVote(request: Request, account: Account, env: Env): Promise<Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return error(400, "invalid_request", 'Send JSON: { "location": "md-kiv" }');
	}
	const id = (body as { location?: unknown })?.location;
	if (!CANDIDATES.some((c) => c.id === id)) {
		return error(400, "invalid_location", "Pick a location id from GET /v1/locations.");
	}

	await env.DB.prepare(
		"INSERT INTO votes (account_id, location) VALUES (?, ?) ON CONFLICT (account_id) DO UPDATE SET location = excluded.location",
	)
		.bind(account.id, id)
		.run();
	return json({ location: id });
}

export async function removeVote(account: Account, env: Env): Promise<Response> {
	await env.DB.prepare("DELETE FROM votes WHERE account_id = ?").bind(account.id).run();
	return json({ location: null });
}
