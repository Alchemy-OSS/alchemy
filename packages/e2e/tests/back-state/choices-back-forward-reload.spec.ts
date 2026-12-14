import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Choices on the public pages stay as picked after Back, Forward and reload,
 * and a shared address opens with them (playwright.back-state.config.ts).
 */

const SHOTS = join(
	import.meta.dirname,
	"..",
	"..",
	"test-results",
	"back-state-shots"
);

const isPhone = () => test.info().project.name.startsWith("phone");

test.beforeEach(async ({ page }) => {
	// next-themes reads the theme from storage; the site defaults to dark.
	const theme =
		test.info().project.use.colorScheme === "light" ? "light" : "dark";
	await page.addInitScript((value) => {
		window.localStorage.setItem("theme", value);
	}, theme);
});

/**
 * Clicks need React on the page: wait until the app's client has booted and
 * given the address-driven choices a moment to render.
 */
async function settle(page: Page) {
	await page.waitForFunction(() => "next" in window);
	await page.waitForTimeout(500);
}

/**
 * Saves a screenshot with `target` just under the sticky header, so the
 * picture shows the choice being checked. The site scrolls smoothly; this
 * jumps, so the picture is never taken mid-scroll.
 */
async function shot(page: Page, target: Locator, name: string) {
	mkdirSync(SHOTS, { recursive: true });
	await target.first().evaluate((element) => {
		const top = element.getBoundingClientRect().top + window.scrollY - 88;
		window.scrollTo({ behavior: "instant", top: Math.max(0, top) });
	});
	await page.waitForTimeout(300);
	await page.screenshot({
		path: join(SHOTS, `${test.info().project.name}-${name}.png`),
	});
}

function pressed(page: Page, scope: string, selector: string) {
	return expect(page.locator(scope).locator(selector)).toHaveAttribute(
		"aria-pressed",
		"true"
	);
}

/**
 * An in-app link away: the footer's "All games". On phones the footer's
 * columns are an accordion, so open "Product" first, as a person would.
 */
async function openGamesFromFooter(page: Page) {
	const footer = page.locator("footer");
	if (isPhone()) {
		await footer.getByRole("button", { exact: true, name: "Product" }).click();
	}
	await footer.getByRole("link", { exact: true, name: "All games" }).click();
}

/** The picks made in `pickPricing`, as the page should show them. */
async function expectPricingPicks(page: Page) {
	await expect(page).toHaveURL(/[?&]size=large(&|$)/);
	await pressed(page, "#estimate", '[data-size="large"]');
	await expect(page.locator("#estimate input[type=range]")).toHaveValue("10");
	await expect(page.locator("#estimate")).toContainText("10 hours a day");
	await pressed(page, "#compare", '[data-memory="8gb"]');
	await pressed(page, "#compare", '[data-hours="8"]');
	await expect(
		page.locator('input[name="billing"][value="usage"]')
	).toBeChecked();
	if (isPhone()) {
		await expect(
			page
				.getByRole("group", { name: "Plan to show" })
				.locator('[data-size="extra-large"]')
		).toHaveAttribute("aria-pressed", "true");
	}
}

async function pickPricing(page: Page) {
	await settle(page);
	await page.locator("label", { hasText: "Usage (hourly)" }).click();
	await expect(page).toHaveURL(/billing=usage/);
	await page.locator('#estimate [data-size="large"]').click();
	await expect(page).toHaveURL(/size=large/);
	// From 3 to 10 hours with the keyboard, as a person would.
	const slider = page.locator("#estimate input[type=range]");
	await slider.focus();
	for (let step = 0; step < 7; step += 1) {
		await slider.press("ArrowRight");
	}
	// The slider reaches the address once it rests.
	await expect(page).toHaveURL(/hours=10/);
	await page.locator('#compare [data-memory="8gb"]').click();
	await expect(page).toHaveURL(/compare-memory=8gb/);
	await page.locator('#compare [data-hours="8"]').click();
	await expect(page).toHaveURL(/compare-hours=8/);
	if (isPhone()) {
		await page
			.getByRole("group", { name: "Plan to show" })
			.locator('[data-size="extra-large"]')
			.click();
		await expect(page).toHaveURL(/table-size=extra-large/);
	}
}

test("pricing choices survive Back, Forward and reload", async ({ page }) => {
	await page.goto("/");
	await page.goto("/pricing");
	// Defaults: a bare address, the popular plan, 3 hours, 4 GB, monthly.
	await pressed(page, "#estimate", '[data-size="medium"]');
	await expect(page.locator("#estimate input[type=range]")).toHaveValue("3");
	await pressed(page, "#compare", '[data-memory="4gb"]');
	await pressed(page, "#compare", '[data-hours="3"]');
	const historyBefore = await page.evaluate(() => window.history.length);

	await pickPricing(page);
	await expectPricingPicks(page);
	// Each pick replaced the address; none added a history step.
	expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);

	// In-app link away, then Back (the app's router restores the page).
	await openGamesFromFooter(page);
	await expect(page).toHaveURL(/\/games$/);
	await page.goBack();
	await expectPricingPicks(page);
	await shot(page, page.locator("#estimate"), "pricing-estimate-after-back");

	// Forward to the games page and Back again.
	await page.goForward();
	await expect(page).toHaveURL(/\/games$/);
	await page.goBack();
	await expectPricingPicks(page);

	// A full page load away, Back to the first page, then Forward.
	await page.goto("/games?genre=survival");
	await page.goBack();
	await expectPricingPicks(page);
	await page.goBack();
	await expect(page).toHaveURL(/\/$/);
	await page.goForward();
	await expectPricingPicks(page);
	await shot(page, page.locator("#compare"), "pricing-compare-after-forward");

	await page.reload();
	await expectPricingPicks(page);
	await shot(page, page.locator("#estimate"), "pricing-estimate-after-reload");
	if (isPhone()) {
		await shot(
			page,
			page.getByRole("group", { name: "Plan to show" }),
			"pricing-plan-table-after-reload"
		);
	}
	await shot(
		page,
		page.locator("label", { hasText: "Usage (hourly)" }),
		"pricing-cards-after-reload"
	);
});

test("a shared pricing link opens with its choices; bad values fall back", async ({
	page,
}) => {
	await page.goto(
		"/pricing?size=large&hours=8&compare-memory=8gb&compare-hours=24&billing=usage&table-size=small"
	);
	await pressed(page, "#estimate", '[data-size="large"]');
	await expect(page.locator("#estimate input[type=range]")).toHaveValue("8");
	await pressed(page, "#compare", '[data-memory="8gb"]');
	await pressed(page, "#compare", '[data-hours="24"]');
	await expect(
		page.locator('input[name="billing"][value="usage"]')
	).toBeChecked();

	await page.goto(
		"/pricing?size=huge&hours=99&compare-memory=16gb&compare-hours=5&billing=yearly&table-size=x"
	);
	await settle(page);
	await pressed(page, "#estimate", '[data-size="medium"]');
	await expect(page.locator("#estimate input[type=range]")).toHaveValue("3");
	await pressed(page, "#compare", '[data-memory="4gb"]');
	await pressed(page, "#compare", '[data-hours="3"]');
	await expect(
		page.locator('input[name="billing"][value="monthly"]')
	).toBeChecked();
	if (isPhone()) {
		await expect(
			page
				.getByRole("group", { name: "Plan to show" })
				.locator('[data-size="small"]')
		).toHaveAttribute("aria-pressed", "true");
	}
});

const heroTabs = (page: Page) =>
	page.getByRole("tablist", { name: "Who is setting up" });

async function expectAgentsTab(page: Page) {
	await expect(page).toHaveURL(/[?&]for=agents(&|$)/);
	await expect(page.getByRole("tab", { name: "For agents" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await expect(page.locator("#hero-agents")).toBeVisible();
	await expect(page.getByRole("button", { name: "Copy prompt" })).toBeVisible();
}

test("the home 'For agents' tab survives Back, Forward and reload", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page.getByRole("tab", { name: "For humans" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await settle(page);
	const historyBefore = await page.evaluate(() => window.history.length);
	await page.getByRole("tab", { name: "For agents" }).click();
	await expectAgentsTab(page);
	expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);

	await openGamesFromFooter(page);
	await expect(page).toHaveURL(/\/games$/);
	await page.goBack();
	await expectAgentsTab(page);
	await shot(page, heroTabs(page), "home-agents-after-back");

	await page.goForward();
	await expect(page).toHaveURL(/\/games$/);
	await page.goBack();
	await expectAgentsTab(page);

	await page.goto("/pricing");
	await page.goBack();
	await expectAgentsTab(page);
	await page.goForward();
	await expect(page).toHaveURL(/\/pricing$/);
	await page.goBack();
	await expectAgentsTab(page);
	await shot(page, heroTabs(page), "home-agents-after-forward");

	await page.reload();
	await expectAgentsTab(page);
	await shot(page, heroTabs(page), "home-agents-after-reload");

	// Back to "For humans": the address is bare again and reload keeps it.
	await settle(page);
	await page.getByRole("tab", { name: "For humans" }).click();
	await expect(page).not.toHaveURL(/for=agents/);
	await page.reload();
	await expect(page.getByRole("tab", { name: "For humans" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
});

test("older /#for-agents links open the agent tab and keep it in the address", async ({
	page,
}) => {
	await page.goto("/#for-agents");
	await expectAgentsTab(page);
	await expect(page).not.toHaveURL(/#for-agents/);
	await settle(page);
	await page.getByRole("tab", { name: "For humans" }).click();
	await expect(page).not.toHaveURL(/for=agents/);
	await page.reload();
	await expect(page.getByRole("tab", { name: "For humans" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
	await page.goto("/?for=robots");
	await settle(page);
	await expect(page.getByRole("tab", { name: "For humans" })).toHaveAttribute(
		"aria-selected",
		"true"
	);
});
