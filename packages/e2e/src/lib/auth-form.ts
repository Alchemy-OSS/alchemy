import { expect, type Page } from "@playwright/test";

/**
 * Wait until the form of a sign-in or sign-up page can be used. Until the page
 * knows nobody is signed in, the form is inert, and text typed in it is lost.
 */
export async function waitForAuthForm(page: Page): Promise<void> {
	await expect(page.locator("main [inert]")).toHaveCount(0);
}

/** Open the sign-in or sign-up page and wait for its form. */
export async function openAuthForm(
	page: Page,
	path: "/login" | "/signup"
): Promise<void> {
	await page.goto(path);
	await waitForAuthForm(page);
}
