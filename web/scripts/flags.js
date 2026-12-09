// Copies the flag-icons SVGs the locations page needs into public/flags/.
// Run `npm run flags` after adding a server or vote location with a new country_code.

import { copyFileSync, mkdirSync, readFileSync } from "node:fs";

const FROM = "node_modules/flag-icons";
const TO = "public/flags";

// Every country_code used by a server or a vote location.
const sources = ["src/servers.ts", "src/locations.ts"].map((f) => readFileSync(f, "utf8")).join("");
const codes = [...new Set([...sources.matchAll(/country_code: "([A-Z]{2})"/g)].map((m) => m[1].toLowerCase()))];

mkdirSync(TO, { recursive: true });
copyFileSync(`${FROM}/LICENSE`, `${TO}/LICENSE`);
for (const code of codes) copyFileSync(`${FROM}/flags/4x3/${code}.svg`, `${TO}/${code}.svg`);

console.log(`Copied ${codes.length} flags: ${codes.join(" ")}`);
