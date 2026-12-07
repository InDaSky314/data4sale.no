// Apply the explicit choice before the first paint. With no saved choice,
// the stylesheet's native media query follows the OS, even without JavaScript.
(() => {
	const key = "d4s_theme";
	const sheet = document.getElementById("light-theme");
	const system = "(prefers-color-scheme: light)";
	let choice = "system";

	function apply(value) {
		choice = value === "light" || value === "dark" ? value : "system";
		sheet.media = choice === "system" ? system : choice === "light" ? "all" : "not all";
		const select = document.getElementById("theme-choice");
		if (select) select.value = choice;
	}

	function restore() {
		try {
			apply(localStorage.getItem(key));
		} catch {
			apply(choice);
		}
	}

	restore();
	document.addEventListener("DOMContentLoaded", () => {
		const select = document.getElementById("theme-choice");
		select.value = choice;
		select.parentElement.hidden = false;
		select.addEventListener("change", () => {
			apply(select.value);
			try {
				if (choice === "system") localStorage.removeItem(key);
				else localStorage.setItem(key, choice);
			} catch { /* The current page can still switch when storage is disabled. */ }
		});
	});
	window.addEventListener("pageshow", (event) => { if (event.persisted) restore(); });
	window.addEventListener("storage", (event) => {
		if (event.key === key || event.key === null) restore();
	});
})();
