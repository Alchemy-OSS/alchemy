import { BACKUP_CODE_COUNT } from "@alchemy/shared/account-security";
import { STAFF_RECOVERY_CODE_COUNT } from "@alchemy/shared/staff-sign-in";
import { type Browser, expect, type Page } from "@playwright/test";
import { z } from "zod";

import { test } from "../../src/fixtures";
import {
	enableTwoFactor,
	useOwnClientIp as ownClientIp,
} from "../../src/lib/account-security";
import {
	type Account,
	E2E_PASSWORD,
	freshSession,
	signUp,
} from "../../src/lib/accounts";
import { Api } from "../../src/lib/api";
import { openAuthForm } from "../../src/lib/auth-form";
import { withDb } from "../../src/lib/db";
import { expectHealthyPage, shootLooks } from "../../src/lib/flow-page";
import { addVirtualPasskeyDevice } from "../../src/lib/passkey-device";
import { parseTotpUri, totp } from "../../src/lib/totp";
import { E2E_NEW_ADMIN_EMAILS } from "../../src/stack/env";

const ADMIN_PAGE = "/admin/prices";
const AT_ADMIN_PAGE = /\/admin\/prices$/;
const STEP_MS = 30_000;
const EnabledSchema = z.object({ totpURI: z.string() });

const heading = (page: Page, name: string) =>
	page.getByRole("heading", { exact: true, name });
const button = (page: Page, name: RegExp | string) =>
	page.getByRole("button", { exact: true, name });

/** An admin with nothing set up, after the days everybody had for it. */
async function newAdmin(api: Api, email: string): Promise<Account> {
	const account = { email, name: "E2E Operator", password: E2E_PASSWORD };
	await signUp(api, account);
	// Writes the start of the rule, if nothing asked for it before.
	await api.ok("GET", "/api/auth/step-up/status");
	await withDb((db) =>
		db
			.collection<{ _id: string; noticeEmails: string[] }>("staff_policy")
			.updateOne({ _id: "staff-sign-in" }, { $pull: { noticeEmails: email } })
	);
	return account;
}

/** The same person at another computer, after the password. */
async function otherDevice(browser: Browser, account: Account): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await ownClientIp(page);
	await openAuthForm(page, "/login");
	await page.getByLabel("Email").fill(account.email);
	await page.getByLabel("Password", { exact: true }).fill(account.password);
	await button(page, "Sign in").click();
	await expect(page).not.toHaveURL(/\/login(\?|$)/);
	return page;
}

async function savedCodes(page: Page, count: number): Promise<string[]> {
	await expect(heading(page, "Save your recovery codes")).toBeVisible();
	const codes = page.getByRole("list", { name: "Backup codes" });
	await expect(codes.getByRole("listitem")).toHaveCount(count);
	return codes.getByRole("listitem").allTextContents();
}

/** Leaves the codes for the page that was asked for in the first place. */
async function expectOpened(page: Page, api: Api): Promise<void> {
	await button(page, "I saved my codes").click();
	await expect(heading(page, "Prices")).toBeVisible();
	await expect(page).toHaveURL(AT_ADMIN_PAGE);
	expect((await api.get("/api/admin/staff")).status).toBe(200);
}

test("a new admin sets up an authenticator app and gets to the page", async ({
	api,
	browser,
	isMobile,
	page,
	problems,
}) => {
	const emails = E2E_NEW_ADMIN_EMAILS.app;
	const account = await newAdmin(api, isMobile ? emails.phone : emails.desktop);
	await ownClientIp(page);

	await test.step("the rest of the site works as before", async () => {
		await page.goto("/dashboard");
		await expectHealthyPage(page, "new-admin-dashboard", problems);
		expect(await api.get("/api/admin/staff")).toMatchObject({
			json: { error: { code: "staff_method_required" } },
			status: 403,
		});
	});

	await page.goto(ADMIN_PAGE);
	await expect(heading(page, "Set up your second step")).toBeVisible();
	await expect(button(page, "Not now")).toHaveCount(0);
	await expectHealthyPage(page, "setup-choose", problems);
	await shootLooks(page, "setup-choose");

	const uri = await test.step("password, with a way back", async () => {
		await button(page, /^Authenticator app/).click();
		await button(page, "Back").click();
		await button(page, /^Authenticator app/).click();
		await page.getByLabel("Password", { exact: true }).fill(account.password);
		const answer = page.waitForResponse(/\/two-factor\/enable$/);
		await button(page, "Continue").click();
		return EnabledSchema.parse(await (await answer).json()).totpURI;
	});
	const params = parseTotpUri(uri);

	await test.step("scan, code, recovery codes, page", async () => {
		await expect(heading(page, "Scan the QR code")).toBeVisible();
		await expectHealthyPage(page, "setup-scan", problems);
		await page.getByLabel("Authentication code").fill(totp(params));
		await button(page, "Verify and turn on").click();
		await savedCodes(page, BACKUP_CODE_COUNT);
		await expectHealthyPage(page, "setup-codes", problems);
		await expectOpened(page, api);
		await expectHealthyPage(page, "setup-done", problems);
	});

	await test.step("another device signs in with the app", async () => {
		const other = await otherDevice(browser, account);
		// The code of a moment ago is used up; the next one counts already.
		await other
			.getByLabel("Authentication code", { exact: true })
			.fill(totp(params, Date.now() + STEP_MS));
		await button(other, "Verify").click();
		await expect(other).not.toHaveURL(/\/sign-in\/two-factor/);
		await other.goto(ADMIN_PAGE);
		await expect(heading(other, "Prices")).toBeVisible();
		await other.context().close();
	});
});

test("a new admin sets up a passkey, and a recovery code opens the area elsewhere", async ({
	api,
	browser,
	isMobile,
	page,
	problems,
}) => {
	const emails = E2E_NEW_ADMIN_EMAILS.passkey;
	const account = await newAdmin(api, isMobile ? emails.phone : emails.desktop);
	await ownClientIp(page);
	await addVirtualPasskeyDevice(page);

	await page.goto(ADMIN_PAGE);
	await button(page, /^Passkey/).click();
	await page.getByLabel("Name", { exact: true }).fill("Work laptop");
	await page.getByLabel("Your password").fill(account.password);
	await expectHealthyPage(page, "setup-passkey", problems);
	await button(page, "Continue").click();
	const [code = ""] = await savedCodes(page, STAFF_RECOVERY_CODE_COUNT);
	await expectHealthyPage(page, "setup-passkey-codes", problems);
	await expectOpened(page, api);

	await test.step("another device confirms with a recovery code", async () => {
		const other = await otherDevice(browser, account);
		await other.goto(ADMIN_PAGE);
		await expect(heading(other, "Confirm it's you")).toBeVisible();
		await shootLooks(other, "confirm-page");
		await button(other, "Use a recovery code").click();
		await other.getByLabel("Recovery code", { exact: true }).fill(code);
		await button(other, "Confirm").click();
		await expect(heading(other, "Prices")).toBeVisible();
		await other.context().close();
	});
});

test("an admin resets another one, and confirms it on the way", async ({
	api,
	browser,
	isMobile,
	page,
	problems,
}) => {
	const width = isMobile ? "phone" : "desktop";
	const { lost, reset } = E2E_NEW_ADMIN_EMAILS;

	const lostContext = await browser.newContext();
	const lostApi = new Api(lostContext.request);
	await enableTwoFactor(lostApi, await newAdmin(lostApi, lost[width]));

	const account = await newAdmin(api, reset[width]);
	await ownClientIp(page);
	await addVirtualPasskeyDevice(page);
	await page.goto(ADMIN_PAGE);
	await button(page, /^Passkey/).click();
	await page.getByLabel("Name", { exact: true }).fill("Work laptop");
	await page.getByLabel("Your password").fill(account.password);
	await button(page, "Continue").click();
	await savedCodes(page, STAFF_RECOVERY_CODE_COUNT);
	await expectOpened(page, api);

	await page.goto("/admin");
	// In the page itself: the toast after the reset is a list item too.
	const row = page
		.getByRole("main")
		.getByRole("listitem")
		.filter({ hasText: lost[width] });
	await expect(row).toContainText("Authenticator app");
	await expect(
		page.getByRole("listitem").filter({ hasText: `${reset[width]} · You` })
	).toContainText("Passkey");
	await row.scrollIntoViewIfNeeded();
	await expectHealthyPage(page, "admin-list", problems);
	await shootLooks(page, "admin-list");

	const confirm = page.getByRole("dialog", { name: "Confirm it's you" });
	const resetDialog = page.getByRole("dialog", {
		name: "Reset how they sign in?",
	});
	const askForReset = async () => {
		await resetDialog
			.getByRole("button", { exact: true, name: "Reset" })
			.click();
		await expect(confirm).toBeVisible();
	};
	await row.getByRole("button", { name: "Reset" }).click();
	await resetDialog
		.getByLabel(/^Reason/)
		.fill("Lost the phone, asked in person");

	await test.step("closing the question changes nothing", async () => {
		await askForReset();
		await shootLooks(page, "confirm-dialog");
		await confirm.getByRole("button", { name: "Cancel" }).click();
		await expect(confirm).toHaveCount(0);
		await expect(resetDialog).toBeVisible();
		expect((await freshSession(lostApi))?.user.email).toBe(lost[width]);
	});

	await test.step("confirming it sends the reset again", async () => {
		await askForReset();
		await confirm.getByRole("button", { name: "Use a passkey" }).click();
		await expect(resetDialog).toHaveCount(0);
		await expect(row).toContainText("Not set up");
		expect(await freshSession(lostApi)).toBeNull();
	});
	await lostContext.close();
});
