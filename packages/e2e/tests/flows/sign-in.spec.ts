import { NETWORK_ERROR_TEXT } from "@alchemy/shared/client-errors";
import { expect, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { useOwnClientIp } from "../../src/lib/account-security";
import {
	currentSession,
	newAccount,
	signIn,
	signUp,
} from "../../src/lib/accounts";
import { Api } from "../../src/lib/api";
import { waitForAuthForm } from "../../src/lib/auth-form";
import { openAccountMenu } from "../../src/lib/flow-nav";
import { expectHealthyPage } from "../../src/lib/flow-page";
import { WEB_URL } from "../../src/stack/config";

async function signOutFromMenu(page: Page, isMobile: boolean): Promise<void> {
	const menu = await openAccountMenu(page, isMobile);
	await menu
		.getByRole(isMobile ? "button" : "menuitem", { name: "Sign out" })
		.click();
}

test("sign in: a guarded page asks for it, a wrong password says so, the right one returns to the page, sign out ends it", async ({
	api,
	isMobile,
	page,
	playwright,
	problems,
}) => {
	const account = newAccount("sign-in");
	// Another browser makes the account: this one has never signed in.
	const elsewhere = await playwright.request.newContext();
	await signUp(new Api(elsewhere), account);
	await elsewhere.dispose();
	await useOwnClientIp(page);

	await page.goto("/account/api-keys");
	await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Fapi-keys$/);
	await waitForAuthForm(page);
	await page.getByLabel("Email").fill(account.email);
	const password = page.getByLabel("Password", { exact: true });
	await password.fill("not-the-right-password");
	const submit = page
		.getByRole("main")
		.getByRole("button", { exact: true, name: "Sign in" });
	await submit.click();
	await expect(
		page.getByRole("alert").filter({ hasText: /email or password/i })
	).toBeVisible();
	expect(await currentSession(api)).toBeNull();
	await password.fill(account.password);
	const signInRoute = "**/api/auth/sign-in/email";
	await page.route(signInRoute, (route) => route.abort());
	await submit.click();
	await expect(
		page.getByRole("alert").filter({ hasText: NETWORK_ERROR_TEXT })
	).toBeVisible();
	await page.unroute(signInRoute);
	// The browser itself logs the refused and the stopped request.
	problems.length = 0;

	await submit.click();
	await expect(page).toHaveURL(`${WEB_URL}/account/api-keys`);
	await expectHealthyPage(page, "signed-in", problems);

	await test.step("sign out from the dashboard", async () => {
		await page.goto("/dashboard");
		await signOutFromMenu(page, isMobile);
		await expect(page).toHaveURL(`${WEB_URL}/`);
		expect(await currentSession(api)).toBeNull();
		await page.goto("/dashboard");
		await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
		// What the open dashboard still asked for was refused, as it should be.
		problems.length = 0;
	});

	await test.step("sign out from a page that is open to everyone", async () => {
		await signIn(api, account);
		// The browser does not know of this session yet: by way of the sign-in page.
		await page.goto("/dashboard");
		await expect(page).toHaveURL(`${WEB_URL}/dashboard`);
		await expectHealthyPage(page, "signed-in-again", problems);
		await page.goto("/support");
		await signOutFromMenu(page, isMobile);
		await expect(page).toHaveURL(`${WEB_URL}/`);
		expect(await currentSession(api)).toBeNull();
		// Nothing of the account stays in a browser that others may use.
		expect(
			await page.evaluate(() => localStorage.getItem("alchemy:signed-in"))
		).toBeNull();
	});
});
