import { expect, type Page, test } from "@playwright/test";

import { shoot } from "./drawer";
import { Finger } from "./finger";
import {
	barIn,
	expectAtRest,
	expectNoSlide,
	expectScrolls,
	expectStartsOnTop,
	framesIn,
	proveSlide,
	type Sliding,
} from "./slide";

/*
 * The public pages with tabs, checked the same way on the stack inside the
 * runner (tests/flows) and on the live site (tests/live).
 */

const DEPLOYING = /^Example: deploying/;
const DESKTOP = { height: 900, width: 1440 };

interface PublicTabs {
	find: (page: Page) => Sliding;
	name: string;
	path: string;
}

const GAMES: PublicTabs = {
	find: (page) => ({
		bar: barIn(page.getByRole("group", { name: "Filter by genre" })),
		frame: framesIn(page),
	}),
	name: "games",
	path: "/games",
};

const HERO: PublicTabs = {
	find: (page) => ({
		bar: page.getByRole("tablist", { name: "Who is setting up" }),
		frame: framesIn(page).filter({ has: page.locator("#hero-humans") }),
	}),
	name: "home-hero",
	path: "/",
};

const PLANS: PublicTabs = {
	find: (page) => ({
		bar: barIn(page.getByRole("group", { name: "Plan to show" })),
		frame: framesIn(page).filter({ has: page.getByRole("table") }),
	}),
	name: "pricing-plans",
	path: "/pricing",
};

export const PUBLIC_TABS: readonly PublicTabs[] = [
	HERO,
	{
		find: (page) => {
			const card = page.getByRole("region", { name: DEPLOYING });
			return { bar: barIn(card), frame: framesIn(card) };
		},
		name: "home-deploy",
		path: "/",
	},
	{
		find: (page) => ({
			bar: page.getByRole("tablist", { name: "Panel screens" }),
			frame: framesIn(page).filter({
				has: page.locator("[id^=panel-screen-]"),
			}),
		}),
		name: "home-screens",
		path: "/",
	},
	GAMES,
	PLANS,
];

async function open(page: Page, tabs: PublicTabs): Promise<Sliding> {
	await page.goto(tabs.path, { waitUntil: "networkidle" });
	return tabs.find(page);
}

export async function checkPublicTabs(
	page: Page,
	tabs: PublicTabs
): Promise<void> {
	const sliding = await open(page, tabs);
	await proveSlide(page, await Finger.on(page), sliding, tabs.name);
}

/** From far down the page, and what the browser itself scrolls. */
export async function checkScrolling(page: Page): Promise<void> {
	const finger = await Finger.on(page);
	const sliding = await open(page, GAMES);
	await expectStartsOnTop(page, finger, sliding);
	await shoot(page, "games-from-scrolled");
	await expectScrolls(page, finger, sliding);
}

export async function checkReducedMotion(page: Page): Promise<void> {
	await page.emulateMedia({ reducedMotion: "reduce" });
	const finger = await Finger.on(page);
	const games = await open(page, GAMES);
	const at = { x: 330, y: 400 };
	await expectNoSlide(games, () =>
		finger.drag(at, { x: 170, y: 400 }, { flick: true })
	);
	const hero = await open(page, HERO);
	await expectNoSlide(hero, () =>
		hero.bar.getByRole("tab", { name: "For agents" }).tap()
	);
}

/** From a desktop's width on a tab opens at once. */
export async function checkDesktop(page: Page): Promise<void> {
	await page.setViewportSize(DESKTOP);
	for (const tabs of [PLANS, GAMES, HERO]) {
		await open(page, tabs);
		await shoot(page, `desktop-${tabs.name}`);
	}
	const hero = HERO.find(page);
	await expectNoSlide(hero, () =>
		hero.bar.getByRole("tab", { name: "For agents" }).click()
	);
	const games = await open(page, GAMES);
	await expectNoSlide(games, () =>
		games.bar.locator("[data-tab]").nth(1).click()
	);
	await shoot(page, "desktop-games-picked");
	if (!test.info().project.use.hasTouch) {
		return;
	}
	await test.step("a finger does not move the content either", async () => {
		const finger = await Finger.on(page);
		const tab = await games.bar
			.locator("[data-tab]")
			.nth(1)
			.getAttribute("data-tab");
		await finger.drag({ x: 900, y: 500 }, { x: 500, y: 500 }, { flick: true });
		await expectAtRest(games, tab ?? "");
		await expect(games.frame).toBeVisible();
	});
}
