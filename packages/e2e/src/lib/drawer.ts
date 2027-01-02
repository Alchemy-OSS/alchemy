import { expect, type Locator, type Page, test } from "@playwright/test";

/** How long a drawer may take to come to rest where it should. */
const SETTLE_MS = 15_000;

/** The share of the screen a drawer rests at, with the gap under it. */
export const HALF = { max: 0.52, min: 0.45 };

/**
 * How many pictures in view are still loading. One that its row or card cuts
 * off does not count: the browser may never load it.
 */
function loadingPictures(): Promise<number> {
	const loading = [...document.images].filter((picture) => !picture.complete);
	if (loading.length === 0) {
		return Promise.resolve(0);
	}
	return new Promise((resolve) => {
		const observer = new IntersectionObserver((entries) => {
			observer.disconnect();
			resolve(entries.filter((entry) => entry.intersectionRatio > 0).length);
		});
		for (const picture of loading) {
			observer.observe(picture);
		}
	});
}

/**
 * The same screen in light and in dark, as `<name>-<scheme>.png`. Some
 * pictures have a take for each scheme, which loads once that scheme shows.
 */
export async function shoot(page: Page, name: string): Promise<void> {
	for (const colorScheme of ["dark", "light"] as const) {
		await page.emulateMedia({ colorScheme });
		await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
		await expect.poll(() => page.evaluate(loadingPictures)).toBe(0);
		await page.screenshot({
			path: test.info().outputPath(`${name}-${colorScheme}.png`),
		});
	}
}

/** The share of the screen's height an element takes, once it rests. */
export async function restingShare(page: Page, card: Locator): Promise<number> {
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

export async function expectHalf(page: Page, card: Locator): Promise<void> {
	await expect(async () => {
		const share = await restingShare(page, card);
		expect(share).toBeGreaterThan(HALF.min);
		expect(share).toBeLessThan(HALF.max);
	}).toPass({ timeout: SETTLE_MS });
}

export async function expectTallerThanHalf(
	page: Page,
	card: Locator,
	least: number
): Promise<void> {
	await expect(async () => {
		const share = await restingShare(page, card);
		expect(share).toBeGreaterThan(least);
		expect(share).toBeLessThanOrEqual(0.95);
	}).toPass({ timeout: SETTLE_MS });
}

export function drawerOf(page: Page) {
	const dialog = page.getByRole("dialog");
	return {
		body: dialog.locator("[data-drawer-body]"),
		card: dialog.locator("[data-slot=drawer-card]"),
		dialog,
		handle: dialog.locator("[data-slot=drawer-handle]"),
	};
}
