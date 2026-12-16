import type { Page } from "@playwright/test";

import { OPEN_LOCATION_CITY } from "./locations";

const CONTINUE = /Continue/;
const MINECRAFT_JAVA = /Minecraft: Java/;

/** Deploy wizard: the visible Continue (phones have it in the bottom bar). */
async function nextStep(page: Page): Promise<void> {
	await page.getByRole("button", { name: CONTINUE }).first().click();
}

/** Walk the wizard from /deploy to its region step: Minecraft on Small. */
export async function walkToRegionStep(page: Page): Promise<void> {
	await page.goto("/deploy");
	await page
		.getByRole("radio", { name: MINECRAFT_JAVA })
		.check({ force: true });
	await nextStep(page);
	// By plan id: the trial card is also named "Small".
	await page
		.getByRole("radio")
		.and(page.locator('[value="spark"]'))
		.check({ force: true });
	await nextStep(page);
}

/** Walk the wizard from /deploy to its last step, in the open location. */
export async function walkToConfigureStep(page: Page): Promise<void> {
	await walkToRegionStep(page);
	await page
		.getByRole("radio", { name: OPEN_LOCATION_CITY })
		.check({ force: true });
	await nextStep(page);
}
