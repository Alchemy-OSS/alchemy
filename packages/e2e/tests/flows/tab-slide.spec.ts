import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { Finger } from "../../src/lib/finger";
import { barIn, framesIn, proveSlide } from "../../src/lib/slide";
import {
	checkDesktop,
	checkPublicTabs,
	checkReducedMotion,
	checkScrolling,
	PUBLIC_TABS,
} from "../../src/lib/slide-pages";

/** Tabs that follow a finger on a phone, and only there (#310). */

test.describe("on a phone", () => {
	test.beforeEach(({ isMobile }) => {
		test.skip(!isMobile, "From md up a tab opens at once");
	});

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

	test("tabs slide in the panel", async ({ page, serverUrl }) => {
		const finger = await Finger.on(page);
		await page.goto("/dashboard");
		const status = page.getByRole("group", { name: "Status" });
		await expect(page.locator("[data-server-id]").first()).toBeVisible();
		await proveSlide(
			page,
			finger,
			{ bar: barIn(status), frame: framesIn(page) },
			"dashboard-status"
		);

		await page.goto(`${serverUrl}/players`);
		const lists = page.getByRole("tablist").last();
		await expect(lists).toBeVisible();
		await proveSlide(
			page,
			finger,
			{ bar: lists, frame: framesIn(page).last() },
			"player-lists"
		);

		await page.goto(`${serverUrl}/mods`);
		const sources = page.getByRole("tablist", { name: "Modpack source" });
		await expect(sources).toBeVisible();
		await proveSlide(
			page,
			finger,
			{ bar: sources, frame: framesIn(page).last() },
			"modpack-sources"
		);

		await page.goto("/account/api-keys");
		const clients = page.getByRole("tablist").last();
		await expect(clients).toBeVisible();
		await proveSlide(
			page,
			finger,
			// Above the settings, which scroll to the side by themselves.
			{ bar: clients, down: 20, frame: framesIn(page).last() },
			"agent-clients"
		);
	});
});

test("tabs on a desktop", async ({ isMobile, page }) => {
	test.skip(isMobile, "The desktop project checks this width");
	await checkDesktop(page);
});
