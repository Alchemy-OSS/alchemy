import { expect, type Page } from "@playwright/test";

/**
 * Open the sign-in or sign-up page and wait for its form. Until the page knows
 * nobody is signed in, the form is inert, and text typed in it is lost.
 */
export async function openAuthForm(
	page: Page,
	path: "/login" | "/signup"
): Promise<void> {
	await page.goto(path);
	await expect(page.locator("main [inert]")).toHaveCount(0);
}
