import { expect, test } from "bun:test";

import { addonPaidText } from "./addon-paid";

test("the page after a checkout names the add-on that was paid", () => {
	expect(addonPaidText("extra-memory")).toContain("extra memory");
	expect(addonPaidText("extra-servers")).toContain("extra servers");
	expect(addonPaidText("plan-storage")).toContain("extra storage");
});

test("a new server's checkout keeps the setup page", () => {
	expect(addonPaidText(null)).toBeNull();
	expect(addonPaidText("")).toBeNull();
	expect(addonPaidText("something-else")).toBeNull();
});
