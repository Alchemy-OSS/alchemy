import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { loadDetails, watchSpeed } from "../../src/lib/speed-watch";

/**
 * A server page whose session check failed once swapped the app's sidebar
 * for the site header: the whole page moved 64 px down and 240 px to the
 * left, a layout shift of 0.2 (#130).
 */
const SESSION_CHECK = "/api/auth/get-session";
const MOST_SHIFT = 0.1;

for (const path of ["", "/console"]) {
	test(`server page${path}: a failed session check moves nothing`, async ({
		isMobile,
		page,
		server,
		serverUrl,
	}) => {
		await watchSpeed(page, []);
		await page.route(
			`**${SESSION_CHECK}*`,
			(route) => route.fulfill({ status: 503 }),
			{ times: 1 }
		);
		// The page asks again by itself, without a click or a new visit.
		const secondCheck = page.waitForResponse(
			(response) => response.url().includes(SESSION_CHECK) && response.ok()
		);
		await page.goto(`${serverUrl}${path}`);
		await secondCheck;
		await expect(page.locator("#early-view")).toHaveCount(0);
		await expect(
			page.getByRole("heading", { level: 1, name: server.name })
		).toBeVisible();
		if (!isMobile) {
			await expect(
				page.getByRole("button", { name: "Account menu" })
			).toBeVisible();
		}
		const { shift, shifts } = await loadDetails(page, 0);
		expect(shift, JSON.stringify(shifts)).toBeLessThanOrEqual(MOST_SHIFT);
	});
}
