import { expect, type Page, test } from "@playwright/test";

import {
	drawerOf,
	expectHalf,
	expectTallerThanHalf,
	shoot,
} from "../../src/lib/drawer";
import { Finger, pointOn } from "../../src/lib/finger";

const IPAD = { height: 1180, width: 820 };
const DESKTOP = { height: 900, width: 1440 };

async function openFromBar(page: Page, name: string): Promise<void> {
	await page.goto("/", { waitUntil: "networkidle" });
	await page.getByRole("button", { exact: true, name }).tap();
	await expect(page.getByRole("dialog")).toBeVisible();
}

test("the Games drawer: half, full, scroll, back, closed", async ({ page }) => {
	const finger = await Finger.on(page);
	const { body, card, dialog, handle } = drawerOf(page);
	await openFromBar(page, "Games");
	await shoot(page, "games-half");
	await expectHalf(page, card);

	const from = await pointOn(body);
	await finger.drag(from, { x: from.x, y: from.y - 350 });
	await expectTallerThanHalf(page, card, 0.9);
	await shoot(page, "games-full");

	const middle = await pointOn(body);
	await finger.drag(middle, { x: middle.x, y: middle.y - 200 });
	await expect
		.poll(() => body.evaluate((node) => node.scrollTop))
		.toBeGreaterThan(50);
	await expectTallerThanHalf(page, card, 0.9);
	await shoot(page, "games-scrolled");
	await finger.drag(middle, { x: middle.x, y: middle.y + 300 });
	await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(0);

	await finger.drag(middle, { x: middle.x, y: middle.y + 300 });
	await expectHalf(page, card);
	await handle.tap();
	await expectTallerThanHalf(page, card, 0.9);
	await handle.tap();
	await expectHalf(page, card);
	await dialog.getByRole("textbox").or(dialog.getByRole("searchbox")).tap();
	await expectTallerThanHalf(page, card, 0.9);
	await shoot(page, "games-field-focused");

	const top = await pointOn(card, 30);
	await finger.drag(top, { x: top.x, y: top.y + 330 });
	await expectHalf(page, card);
	const again = await pointOn(card, 30);
	await finger.drag(again, { x: again.x, y: again.y + 340 });
	await expect(dialog).toHaveCount(0);
});

test("the More drawer", async ({ page }) => {
	await openFromBar(page, "More");
	await shoot(page, "more");
	const { card } = drawerOf(page);
	await expect(card).toBeVisible();
});

test("an iPad and a desktop", async ({ page }) => {
	for (const [name, size] of [
		["ipad", IPAD],
		["desktop", DESKTOP],
	] as const) {
		await page.setViewportSize(size);
		await page.goto("/", { waitUntil: "networkidle" });
		await shoot(page, name);
	}
});
