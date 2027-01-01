import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { Finger, pointOn } from "../../src/lib/finger";
import { expectTerminal, sendConsoleCommand } from "../../src/lib/terminal";

/** One agent player poll (30s) plus slack for the WebSocket push. */
const PLAYER_LIST_TIMEOUT_MS = 45_000;
const IPAD = { height: 1180, width: 820 };
const DESKTOP = { height: 900, width: 1440 };
const PHONE = { height: 844, width: 390 };
/** A phone so short that the form is longer than its full drawer. */
const SHORT_PHONE = { height: 568, width: 390 };
/** The share of the screen a drawer rests at, with the gap under it. */
const HALF = { max: 0.52, min: 0.45 };

/** The address the file list is read from. */
const FILE_LIST = /\/api\/servers\/[^/]+\/files(\?|$)/;

/** The same screen in light and in dark, as `<name>-<scheme>.png`. */
async function shoot(page: Page, name: string): Promise<void> {
	for (const colorScheme of ["dark", "light"] as const) {
		await page.emulateMedia({ colorScheme });
		await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
		await page.screenshot({
			path: test.info().outputPath(`${name}-${colorScheme}.png`),
		});
	}
}

/** The share of the screen's height an element takes, once it rests. */
async function restingShare(page: Page, card: Locator): Promise<number> {
	const screen = page.viewportSize()?.height ?? 0;
	let last = -1;
	await expect
		.poll(async () => {
			const box = await card.boundingBox();
			const now = box ? box.height + box.y * 10_000 : 0;
			const still = now === last;
			last = now;
			return still;
		})
		.toBe(true);
	const box = await card.boundingBox();
	return (box?.height ?? 0) / screen;
}

async function expectHalf(page: Page, card: Locator): Promise<void> {
	await expect(async () => {
		const share = await restingShare(page, card);
		expect(share).toBeGreaterThan(HALF.min);
		expect(share).toBeLessThan(HALF.max);
	}).toPass();
}

async function expectTallerThanHalf(
	page: Page,
	card: Locator,
	least: number
): Promise<void> {
	await expect(async () => {
		const share = await restingShare(page, card);
		expect(share).toBeGreaterThan(least);
		expect(share).toBeLessThanOrEqual(0.95);
	}).toPass();
}

function drawerOf(page: Page) {
	const dialog = page.getByRole("dialog");
	return {
		body: dialog.locator("[data-drawer-body]"),
		card: dialog.locator("[data-slot=drawer-card]"),
		dialog,
		handle: dialog.locator("[data-slot=drawer-handle]"),
	};
}

async function openForm(page: Page, serverUrl: string): Promise<void> {
	await page.goto(`${serverUrl}/settings`);
	await page.getByRole("button", { name: "Add channel" }).first().click();
	await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("on a phone", () => {
	test.beforeEach(({ isMobile }) => {
		test.skip(!isMobile, "Drawers and touch gestures are for phones");
	});

	test("a form drawer: half, full, scroll, back to half, closed", async ({
		page,
		serverUrl,
	}) => {
		const finger = await Finger.on(page);
		const { body, card, dialog, handle } = drawerOf(page);
		const submit = dialog.getByRole("button", { name: "Add channel" });
		await openForm(page, serverUrl);

		await test.step("opens at half with its buttons on screen", async () => {
			await expectHalf(page, card);
			await expect(submit).toBeInViewport({ ratio: 1 });
			await shoot(page, "form-half");
		});

		await test.step("a tap on the handle switches heights", async () => {
			await handle.tap();
			await expectTallerThanHalf(page, card, 0.6);
			await expect(submit).toBeInViewport({ ratio: 1 });
			await shoot(page, "form-full");
			await handle.tap();
			await expectHalf(page, card);
		});

		await test.step("a pull up on the content makes it full", async () => {
			const from = await pointOn(body);
			await finger.drag(from, { x: from.x, y: from.y - 330 });
			await expectTallerThanHalf(page, card, 0.6);
			expect(await body.evaluate((node) => node.scrollTop)).toBe(0);
		});

		await test.step("a pull down brings it back, another closes it", async () => {
			const from = await pointOn(card, 60);
			await finger.drag(from, { x: from.x, y: from.y + 280 });
			await expectHalf(page, card);
			const again = await pointOn(card, 60);
			await finger.drag(again, { x: again.x, y: again.y + 330 });
			await expect(dialog).toHaveCount(0);
		});

		await test.step("the next visit starts at half; a field makes it full", async () => {
			await page.getByRole("button", { name: "Add channel" }).first().click();
			await expectHalf(page, card);
			await dialog.getByRole("textbox").first().tap();
			await expectTallerThanHalf(page, card, 0.6);
			await expect(dialog.getByRole("textbox").first()).toBeFocused();
			await shoot(page, "form-field-focused");
		});

		await test.step("longer than the screen: it scrolls at full only", async () => {
			await page.getByRole("button", { name: "Cancel" }).click();
			await expect(dialog).toHaveCount(0);
			await page.setViewportSize(SHORT_PHONE);
			await page.getByRole("button", { name: "Add channel" }).first().click();
			await expectHalf(page, card);
			const from = await pointOn(body);
			await finger.drag(from, { x: from.x, y: from.y - 250 });
			await expectTallerThanHalf(page, card, 0.9);
			await expect(submit).toBeInViewport({ ratio: 1 });

			const low = await pointOn(body);
			await finger.drag(low, { x: low.x, y: low.y - 150 });
			await expect
				.poll(() => body.evaluate((node) => node.scrollTop))
				.toBeGreaterThan(50);
			await expectTallerThanHalf(page, card, 0.9);
			await shoot(page, "form-full-scrolled");

			// From the middle of the content a pull down scrolls it back first.
			await finger.drag(low, { x: low.x, y: low.y + 200 });
			await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(0);
			await expectTallerThanHalf(page, card, 0.9);
			await finger.drag(low, { x: low.x, y: low.y + 180 });
			await expectHalf(page, card);
			await page.setViewportSize(PHONE);
		});
	});

	test("the server's More drawer and a short menu", async ({
		page,
		serverUrl,
	}) => {
		const finger = await Finger.on(page);
		const { card, dialog } = drawerOf(page);

		await test.step("more sections", async () => {
			await page.setViewportSize(SHORT_PHONE);
			await page.goto(serverUrl);
			await page
				.getByRole("navigation", { exact: true, name: "Server sections" })
				.getByRole("button")
				.last()
				.click();
			await expectHalf(page, card);
			await shoot(page, "long-half");
			const from = await pointOn(card);
			await finger.drag(from, { x: from.x, y: from.y - 240 });
			await expectTallerThanHalf(page, card, 0.6);
			await shoot(page, "long-full");
			const top = await pointOn(card, 40);
			await finger.drag(top, { x: top.x, y: top.y + 190 });
			await expectHalf(page, card);
			const again = await pointOn(card, 40);
			await finger.drag(
				again,
				{ x: again.x, y: again.y + 200 },
				{ flick: true }
			);
			await expect(dialog).toHaveCount(0);
			await page.setViewportSize(PHONE);
		});

		await test.step("a file's menu keeps its height", async () => {
			await page.goto(`${serverUrl}/files`);
			const more = page.getByRole("button", {
				name: "Actions for server.properties",
			});
			await more.tap();
			const menu = page.getByRole("menu");
			await expect(menu).toBeVisible();
			expect(await restingShare(page, menu)).toBeLessThan(HALF.max);
			await shoot(page, "short-menu");
			const from = await pointOn(menu, 30);
			await finger.drag(from, { x: from.x, y: from.y + 260 });
			await expect(menu).toHaveCount(0);
		});

		await test.step("a long menu is pulled up like a drawer", async () => {
			await page.setViewportSize(SHORT_PHONE);
			await page
				.getByRole("button", { name: "Actions for server.properties" })
				.tap();
			const menu = page.getByRole("menu");
			await expectHalf(page, menu);
			await shoot(page, "long-menu-half");
			const from = await pointOn(menu);
			await finger.drag(from, { x: from.x, y: from.y - 220 });
			await expectTallerThanHalf(page, menu, 0.55);
			await shoot(page, "long-menu-full");
			const top = await pointOn(menu, 30);
			await finger.drag(top, { x: top.x, y: top.y + 170 });
			await expectHalf(page, menu);
			const again = await pointOn(menu, 30);
			await finger.drag(again, { x: again.x, y: again.y + 230 });
			await expect(menu).toHaveCount(0);
		});
	});

	test("hold, swipe between tabs and pull to refresh", async ({
		page,
		serverUrl,
	}) => {
		const finger = await Finger.on(page);
		const menu = page.getByRole("menu");

		await test.step("holding a file opens its menu", async () => {
			await page.goto(`${serverUrl}/files`);
			const row = page.getByRole("row", { name: /server\.properties/ }).first();
			await expect(row).toBeVisible();
			await finger.hold(await pointOn(row));
			await expect(menu).toBeVisible();
			await shoot(page, "hold-file");
			await page.keyboard.press("Escape");
			await expect(menu).toHaveCount(0);
		});

		await test.step("pulling the page down loads the files again", async () => {
			await page.evaluate(() => window.scrollTo(0, 0));
			const mark = page.locator("[data-slot=pull-to-refresh]");
			const again = page.waitForResponse((response) =>
				FILE_LIST.test(response.url())
			);
			await page.route(FILE_LIST, async (route) => {
				await shoot(page, "pull-to-refresh");
				await route.continue();
			});
			await finger.drag({ x: 195, y: 200 }, { x: 195, y: 420 });
			expect((await again).ok()).toBe(true);
			await expect(mark).toHaveCount(0);
			await page.unrouteAll({ behavior: "wait" });
		});

		await test.step("a player's row and the player lists", async () => {
			await page.goto(`${serverUrl}/console`);
			await expectTerminal(page, /Done \(/);
			await sendConsoleCommand(page, "join Steve");
			await expectTerminal(page, /Steve joined the game/);
			await page.goto(`${serverUrl}/players`);
			const row = page.getByRole("row", { name: /Steve/ }).first();
			await expect(row).toBeVisible({ timeout: PLAYER_LIST_TIMEOUT_MS });
			await finger.hold(await pointOn(row));
			await expect(menu).toBeVisible();
			await shoot(page, "hold-player");
			await page.keyboard.press("Escape");
			await expect(menu).toHaveCount(0);

			const tabs = page.getByRole("tablist").last().getByRole("tab");
			const panel = page.getByRole("tabpanel");
			await panel.scrollIntoViewIfNeeded();
			await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
			const at = await pointOn(panel);
			await finger.drag(
				{ x: 300, y: at.y },
				{ x: 90, y: at.y },
				{ flick: true }
			);
			await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
			await shoot(page, "swipe-tabs");
			await finger.drag(
				{ x: 90, y: at.y },
				{ x: 300, y: at.y },
				{ flick: true }
			);
			await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
		});
	});
});

test("an iPad and a desktop keep the centred dialog", async ({
	isMobile,
	page,
	serverUrl,
}) => {
	const size = isMobile ? IPAD : DESKTOP;
	await page.setViewportSize(size);
	await openForm(page, serverUrl);
	const dialog = page.getByRole("dialog");
	await expect(dialog.locator("[data-slot=drawer-card]")).toHaveCount(0);
	await expect(async () => {
		const box = await dialog.boundingBox();
		const middle = (box?.y ?? 0) + (box?.height ?? 0) / 2;
		expect(Math.abs(middle - size.height / 2)).toBeLessThan(2);
	}).toPass();
	await shoot(page, isMobile ? "ipad" : "desktop");
});
