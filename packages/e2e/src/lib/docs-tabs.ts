import { expect, type Page, test } from "@playwright/test";

import { shoot } from "./drawer";
import { Finger } from "./finger";
import {
	bringUp,
	expectAtRest,
	expectNoSlide,
	framesIn,
	proveSlide,
	type Sliding,
} from "./slide";

/*
 * The tabs of the docs (apps/fumadocs/src/components/tabs.tsx), checked the
 * same way on a build inside the runner and on the live docs (tests/docs).
 */

/** Six clients, so its bar scrolls, and a code line wider than a phone. */
const PAGE = "/docs/ai-agents/mcp";
/** Here a code block is all there is in a tab. */
const CODE_PAGE = "/docs/quickstart";
const DESKTOP = { height: 900, width: 1440 };
const PANELS = /role="tabpanel"/g;
/** Below the docs header and its "On this page" bar, in px. */
const TOP = 110;
/** On the text above the code, in px below the top of the content. */
const DOWN = 28;

async function open(page: Page, path: string): Promise<Sliding> {
	await page.goto(path, { waitUntil: "networkidle" });
	const sliding = {
		bar: page.getByRole("tablist").first(),
		down: DOWN,
		frame: framesIn(page).first(),
		top: TOP,
	};
	await bringUp(sliding);
	return sliding;
}

/** A code line moves while it has more to show; else the tab does. */
async function checkCode(
	page: Page,
	finger: Finger,
	sliding: Sliding
): Promise<void> {
	const code = sliding.frame
		.locator("[data-pane=claude-code] .fd-scroll-container")
		.first();
	const on = async () => {
		const box = await code.boundingBox();
		if (!box) {
			throw new Error("The code is not on the screen");
		}
		return { x: 290, y: box.y + box.height / 2 };
	};

	await test.step("a finger on a wide code line scrolls the code", async () => {
		const from = await on();
		await finger.drag(from, { x: from.x - 200, y: from.y });
		await expect
			.poll(() => code.evaluate((el) => el.scrollLeft))
			.toBeGreaterThan(100);
		await expectAtRest(sliding, "claude-code");
		await shoot(page, "docs-code-scrolled");
	});

	await test.step("a finger on code that fits moves the tab", async () => {
		await code.evaluate((el) => {
			el.scrollTo({ left: 0 });
			const text = el.querySelector("code");
			if (text) {
				text.textContent = "npx alchemy";
			}
		});
		const more = await code.evaluate((el) => el.scrollWidth - el.clientWidth);
		expect(more).toBe(0);
		const from = await on();
		await finger.drag(from, { x: from.x - 230, y: from.y });
		await expectAtRest(sliding, "claude-desktop");
	});
}

export async function checkDocsTabs(page: Page): Promise<void> {
	const html = await (await page.request.get(PAGE)).text();
	expect(html.match(PANELS)).toHaveLength(1);

	const sliding = await open(page, PAGE);
	await shoot(page, "docs-rest");
	await proveSlide(page, await Finger.on(page), sliding, "docs-clients");

	await test.step("the last of six tabs is in view on its bar", async () => {
		await sliding.bar.getByRole("tab").last().tap();
		await expectAtRest(sliding, "windsurf");
		await expect(sliding.bar.getByRole("tab").last()).toBeInViewport({
			ratio: 0.9,
		});
		await bringUp(sliding);
		await shoot(page, "docs-last");
	});

	await checkCode(page, await Finger.on(page), await open(page, PAGE));
}

/** From a desktop's width on a tab opens at once, with the keyboard too. */
export async function checkDocsDesktop(page: Page): Promise<void> {
	await page.setViewportSize(DESKTOP);
	await open(page, CODE_PAGE);
	await shoot(page, "docs-desktop-code");
	const sliding = await open(page, PAGE);
	await shoot(page, "docs-desktop-rest");
	await expectNoSlide(sliding, () =>
		sliding.bar.getByRole("tab").nth(1).click()
	);
	await page.keyboard.press("ArrowRight");
	await expect(sliding.bar.getByRole("tab").nth(2)).toBeFocused();
	await page.keyboard.press("Enter");
	await expectAtRest(sliding, "cursor");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("Space");
	await expectAtRest(sliding, "vs-code");
}
