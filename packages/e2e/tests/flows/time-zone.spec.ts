import { expect, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { WEB_URL } from "../../src/stack/config";

/** Always on different days: they are 25 hours apart. */
const AHEAD = "Pacific/Kiritimati";
const BEHIND = "Pacific/Pago_Pago";
const PICKED = "Asia/Tokyo";
const PREFERENCES = "/account/preferences";
const SPACES = /\s+/g;

/**
 * The loading placeholder is a copy of the page inside an `aria-hidden` box, so
 * a search by role never finds its button.
 */
const zoneField = (page: Page) =>
	page.getByLabel("Show times in").and(page.getByRole("button"));

/** `/status` says when it last checked: that moment, as shown in `timeZone`. */
async function expectStatusTimeIn(page: Page, timeZone: string): Promise<void> {
	await page.goto("/status");
	const time = page.getByRole("main").locator("time").first();
	const iso = await time.getAttribute("datetime");
	const expected = new Intl.DateTimeFormat("en", {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone,
	}).format(new Date(iso ?? ""));
	await expect
		.poll(async () => (await time.innerText()).replace(SPACES, " "))
		.toBe(expected.replace(SPACES, " "));
}

test.use({ timezoneId: AHEAD });

test("times follow the browser, or the zone picked in the account", async ({
	account: _account,
	browser,
	context,
	page,
}) => {
	const { cookies } = await context.storageState();
	const elsewhere = await browser.newContext({
		baseURL: WEB_URL,
		storageState: { cookies, origins: [] },
		timezoneId: BEHIND,
	});
	const otherPage = await elsewhere.newPage();

	await test.step("Auto shows each browser its own zone", async () => {
		await page.goto(PREFERENCES);
		await expect(zoneField(page)).toHaveText(`Auto (${AHEAD})`);
		await expectStatusTimeIn(page, AHEAD);
		await otherPage.goto(PREFERENCES);
		await expect(zoneField(otherPage)).toHaveText("Auto (Pacific/Pago Pago)");
		await expectStatusTimeIn(otherPage, BEHIND);
	});

	await test.step("a zone picked in one browser is used in both", async () => {
		await page.goto(PREFERENCES);
		await zoneField(page).click();
		await page.getByPlaceholder("Search time zones…").fill(PICKED);
		await page.getByRole("option", { exact: true, name: PICKED }).click();
		await expect(page.getByText("Time zone saved")).toBeVisible();
		await expect(zoneField(page)).toHaveText(PICKED);
		await expectStatusTimeIn(page, PICKED);
		await otherPage.goto(PREFERENCES);
		await expect(zoneField(otherPage)).toHaveText(PICKED);
		await expectStatusTimeIn(otherPage, PICKED);
	});

	await test.step("back to Auto", async () => {
		await page.goto(PREFERENCES);
		await zoneField(page).click();
		await page.getByPlaceholder("Search time zones…").fill("Auto");
		await page.getByRole("option", { name: `Auto (${AHEAD})` }).click();
		await expect(zoneField(page)).toHaveText(`Auto (${AHEAD})`);
		await expectStatusTimeIn(page, AHEAD);
	});
	await elsewhere.close();
});
