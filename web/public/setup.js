import { copy } from "./common.js";

// Commands remain selectable when scripting or clipboard access is unavailable.
for (const block of document.querySelectorAll("pre.code")) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "copy-icon";
	button.setAttribute("aria-label", block.textContent.includes("\n") ? "Copy code sample" : "Copy " + block.textContent);
	button.title = button.getAttribute("aria-label");
	const row = document.createElement("div");
	row.className = "command-row";
	block.before(row);
	row.append(block, button);

	button.addEventListener("click", () => copy(button, block.textContent, block));
}
