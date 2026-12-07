import { json } from "./http";

// Public details of each VPN server, used to build client configs.
const RELAYS = [
	{
		id: "no-osl-01",
		city: "Oslo",
		country: "Norway",
		country_code: "NO",
		lat: 59.91,
		lon: 10.75,
		provider: "EDIS Global",
		endpoint: "no-osl-01.nodata4sale.net:51820",
		public_key: "aRGKnN2vorvsjPldGoqJn3G2c6KDST4BCRiCAvAPvG8=",
		dns: ["10.64.0.1", "fd64:da7a::1"],
	},
];

export function listRelays(): Response {
	return json({ relays: RELAYS });
}
