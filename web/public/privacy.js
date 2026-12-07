import { $, api, setMsg } from "./common.js";

const form = $("waitlist-remove");

form.addEventListener("submit", async (e) => {
	e.preventDefault();
	try {
		await api("/v1/waitlist/remove", { method: "POST", body: JSON.stringify({ email: $("remove-email").value }) });
		form.reset();
		setMsg($("remove-msg"), "Done. That address is no longer on the waitlist.", "ok");
	} catch (err) {
		setMsg($("remove-msg"), err.message, "error");
	}
});
