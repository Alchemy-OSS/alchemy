import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { runCommand, waitForConsoleLine } from "../../src/lib/v7";
import { WEB_URL } from "../../src/stack/config";

/**
 * The first look at a signed-in page before its scripts are there (#130). The
 * scripts are held back, so only the page's own HTML can show anything.
 */
const SCRIPTS = "**/_next/static/**/*.js*";
const EARLY = "#early-view";

/** How far the page's own element may be from the early one, in pixels. */
const SAME_PLACE_PX = 8;

async function placeOf(element: Locator): Promise<{ x: number; y: number }> {
	const box = await element.boundingBox();
	return { x: box?.x ?? -1, y: box?.y ?? -1 };
}

/** What a person is about to tap must not move when the page takes over. */
function expectSamePlace(
	before: { x: number; y: number },
	after: { x: number; y: number }
): void {
	expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(SAME_PLACE_PX);
	expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(SAME_PLACE_PX);
}

async function holdScripts(page: Page): Promise<() => Promise<void>> {
	let release: () => void = () => undefined;
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(SCRIPTS, async (route) => {
		await released;
		await route.continue();
	});
	return async () => {
		release();
		await page.unroute(SCRIPTS);
	};
}

test("dashboard: the servers show before the scripts, then the page takes over", async ({
	api,
	page,
	server,
}, testInfo) => {
	const name = `<img src=x onerror=alert(1)> ${server.name}`
		.slice(0, 48)
		.trim();
	await api.ok("PATCH", `/api/servers/${server.id}`, { name });
	const releaseScripts = await holdScripts(page);
	await page.goto(`${WEB_URL}/dashboard`, { waitUntil: "commit" });
	const early = page.locator(EARLY);
	const link = early.getByRole("link", { exact: true, name });
	await expect(link).toBeVisible();
	await expect(link).toHaveAttribute("href", `/servers/${server.id}`);
	await expect(early.locator("img")).toHaveCount(0);
	await expect(early.getByText("Running", { exact: true })).toBeVisible();
	const before = await placeOf(link);
	await page.screenshot({ path: testInfo.outputPath("early.png") });

	await releaseScripts();
	await expect(early).toHaveCount(0);
	const own = page.getByRole("main").getByRole("link", { exact: true, name });
	await expect(own).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("page.png") });
	expectSamePlace(before, await placeOf(own));
});

test("dashboard: another display setting leaves the drawing to the page", async ({
	page,
	server,
}) => {
	await page.addInitScript(() => {
		try {
			localStorage.setItem(
				"alchemy.dashboard.prefs",
				JSON.stringify({ view: "grid" })
			);
		} catch {
			// about:blank has no storage
		}
	});
	const releaseScripts = await holdScripts(page);
	const answer = page.waitForResponse(/\/api\/servers\?/);
	await page.goto(`${WEB_URL}/dashboard`, { waitUntil: "commit" });
	await (await answer).finished();
	await expect(page.locator(EARLY)).toBeHidden();
	await releaseScripts();
	await expect(
		page.getByRole("main").getByRole("link", { name: server.name }).first()
	).toBeVisible();
});

test("server page: name, address and console lines before the scripts", async ({
	api,
	context,
	page,
	server,
	serverUrl,
}, testInfo) => {
	const marker = `early-${Date.now().toString(36)}`;
	await runCommand(api, server.id, `say ${marker}`);
	await waitForConsoleLine(api, server.id, marker);
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const releaseScripts = await holdScripts(page);
	await page.goto(`${serverUrl}/console`, { waitUntil: "commit" });
	const early = page.locator(EARLY);
	const title = early.getByRole("heading", { level: 1, name: server.name });
	await expect(title).toBeVisible();
	const before = await placeOf(title);
	await expect(
		early.getByRole("log", { name: "Server console output" })
	).toContainText(marker);
	await page.screenshot({ path: testInfo.outputPath("early.png") });
	await early.getByRole("button", { name: /^Copy address / }).click();
	await expect(
		early.getByRole("button", { name: "Address copied" })
	).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		server.connectAddress ?? ""
	);

	await releaseScripts();
	await expect(early).toHaveCount(0);
	const own = page.getByRole("heading", { level: 1, name: server.name });
	await expect(own).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("page.png") });
	expectSamePlace(before, await placeOf(own));
	await expect(
		page.getByRole("log", { name: "Server console output" })
	).toBeVisible();
});
