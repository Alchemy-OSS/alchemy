import { expect, type Locator, type Page, test } from "@playwright/test";

/** Text of the app's own error screens and of a section that failed to load. */
const ERROR_SCREEN = /something went wrong|couldn't load|could not load/i;
/** A phone drawer covers about half of the screen, never more than this. */
const MAX_DRAWER_SHARE = 0.55;
/** Room a drawer card may leave under itself for the phone's home bar. */
const MAX_DRAWER_GAP = 24;

/** How far the page scrolls sideways, in pixels; 0 or less is right. */
export function horizontalOverflow(page: Page): Promise<number> {
	return page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
}

/**
 * The page in front of a visitor is whole: it has its heading, finished
 * loading, shows no error screen, does not scroll sideways and raised no
 * error. A screenshot lands in the test's output folder as `<name>.png`.
 */
export async function expectHealthyPage(
	page: Page,
	name: string,
	problems: readonly string[]
): Promise<void> {
	await expect(
		page.getByRole("heading", { level: 1 }).first(),
		`${name}: heading`
	).toBeVisible();
	await page.waitForLoadState("networkidle");
	await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
	await expect(
		page.getByRole("main").getByText(ERROR_SCREEN),
		`${name}: no error screen`
	).toHaveCount(0);
	expect(
		await horizontalOverflow(page),
		`${name}: sideways scroll`
	).toBeLessThanOrEqual(0);
	expect(problems, `${name}: browser errors`).toEqual([]);
}

/**
 * Pictures of what is on screen in the light and the dark look, as
 * `<name>-light.png` and `<name>-dark.png` in the test's output folder.
 */
export async function shootLooks(page: Page, name: string): Promise<void> {
	for (const colorScheme of ["dark", "light"] as const) {
		await page.emulateMedia({ colorScheme });
		await expect(page.locator("html")).toHaveClass(
			new RegExp(`(^| )${colorScheme}( |$)`)
		);
		await page.screenshot({
			animations: "disabled",
			path: test.info().outputPath(`${name}-${colorScheme}.png`),
		});
	}
}

/** Phones: the page never shows through the labels of the bottom bar. */
export async function expectBarBacked(page: Page): Promise<void> {
	const bar = await page.locator("[data-mobile-bar]").boundingBox();
	const fade = await page.locator("[data-mobile-bar-fade]").boundingBox();
	expect(bar, "bottom bar").not.toBeNull();
	expect(fade, "page colour behind the bottom bar").not.toBeNull();
	expect(fade?.y).toBeLessThanOrEqual(bar?.y ?? 0);
}

/** On a phone, menus and dialogs are drawers along the bottom edge. */
export async function expectBottomDrawer(
	page: Page,
	dialog: Locator
): Promise<void> {
	const height = page.viewportSize()?.height ?? 0;
	await expect(dialog).toBeVisible();
	// A dialog's own box has the full height; its card is the part that shows.
	const inner = dialog.locator("[data-slot=drawer-card]");
	const card = (await inner.count()) > 0 ? inner.first() : dialog;
	// The drawer slides in: wait until it rests on the bottom edge.
	await expect
		.poll(async () => {
			const box = await card.boundingBox();
			return box ? height - (box.y + box.height) : Number.NaN;
		})
		.toBeLessThanOrEqual(MAX_DRAWER_GAP);
	const box = await card.boundingBox();
	expect(box?.height).toBeLessThanOrEqual(height * MAX_DRAWER_SHARE);
}
