import { test } from "@playwright/test";

import {
	checkDesktop,
	checkPublicTabs,
	checkReducedMotion,
	checkScrolling,
	PUBLIC_TABS,
} from "../../src/lib/slide-pages";

for (const tabs of PUBLIC_TABS) {
	test(`tabs slide: ${tabs.name}`, async ({ page }) => {
		await checkPublicTabs(page, tabs);
	});
}

test("tabs and scrolling", async ({ page }) => {
	await checkScrolling(page);
});

test("tabs with reduced motion", async ({ page }) => {
	await checkReducedMotion(page);
});

test("tabs on a desktop", async ({ page }) => {
	await checkDesktop(page);
});
