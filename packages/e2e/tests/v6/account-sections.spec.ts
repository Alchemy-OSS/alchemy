import {
	ACCOUNT_SECURITY_PATH,
	EMAIL_CHANGE_CONFIRM_PATH,
} from "@alchemy/shared/account-security";
import { expect, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { signOut, useOwnClientIp } from "../../src/lib/account-security";
import {
	clientIpHeaders,
	freshSession,
	signIn,
	uniqueEmail,
} from "../../src/lib/accounts";
import { Api } from "../../src/lib/api";
import { mailsTo, waitForLink } from "../../src/lib/mail";

const NEW_PASSWORD = "a-brand-new-passphrase-42";
const CHANGE_LINK = new RegExp(`${EMAIL_CHANGE_CONFIRM_PATH}\\?`);
const LOGIN_PAGE = /\/login(\?|$)/;

/** A fingerprint reader that always says yes, for this page only. */
async function addVirtualPasskeyDevice(page: Page): Promise<void> {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("WebAuthn.enable");
	await cdp.send("WebAuthn.addVirtualAuthenticator", {
		options: {
			automaticPresenceSimulation: true,
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			protocol: "ctap2",
			transport: "internal",
		},
	});
}

test("account security: change the email with the mailed link", async ({
	account,
	api,
	page,
}) => {
	await useOwnClientIp(page);
	const newEmail = uniqueEmail("moved");
	await page.goto(ACCOUNT_SECURITY_PATH);

	await test.step("a wrong password is refused and no link goes out", async () => {
		await page.getByRole("button", { name: "Change email" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("New email").fill(newEmail);
		await dialog.getByLabel("Your password").fill("not-the-password");
		await dialog.getByRole("button", { name: "Send link" }).click();
		await expect(dialog.getByRole("alert")).toBeVisible();
		expect(await mailsTo(newEmail)).toHaveLength(0);
	});

	await test.step("the right password sends a link and a notice", async () => {
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Your password").fill(account.password);
		await dialog.getByRole("button", { name: "Send link" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText(`Check ${newEmail} for`)).toBeVisible();
		// Nothing has changed until the link is opened.
		expect((await freshSession(api))?.user.email).toBe(account.email);
	});

	await test.step("the link changes the address and the page shows it", async () => {
		await page.goto(await waitForLink(newEmail, CHANGE_LINK));
		await expect(page).toHaveURL(new RegExp(ACCOUNT_SECURITY_PATH));
		await expect(
			page.getByText(newEmail, { exact: true }).first()
		).toBeVisible();
	});

	await test.step("only the new address signs in", async () => {
		await signOut(api);
		const old = await api.call(
			"POST",
			"/api/auth/sign-in/email",
			{ email: account.email, password: account.password },
			clientIpHeaders()
		);
		expect(old.status).toBe(401);
		await signIn(api, { ...account, email: newEmail });
		expect((await freshSession(api))?.user.email).toBe(newEmail);
	});
});

test("account security: change the password and sign out other devices", async ({
	account,
	api,
	browser,
	page,
}) => {
	await useOwnClientIp(page);
	const otherDevice = await browser.newContext();
	const other = new Api(otherDevice.request);
	await signIn(other, account);
	expect((await freshSession(other))?.user.email).toBe(account.email);

	await page.goto(ACCOUNT_SECURITY_PATH);
	await page.getByRole("button", { name: "Change password" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Current password").fill(account.password);
	await dialog.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
	await dialog.getByLabel("Repeat new password").fill(NEW_PASSWORD);
	await dialog.getByRole("button", { name: "Change password" }).click();
	await expect(page.getByText("Password changed")).toBeVisible();

	expect((await freshSession(api))?.user.email).toBe(account.email);
	expect(await freshSession(other)).toBeNull();
	const old = await other.call(
		"POST",
		"/api/auth/sign-in/email",
		{ email: account.email, password: account.password },
		clientIpHeaders()
	);
	expect(old.status).toBe(401);
	await signIn(other, { ...account, password: NEW_PASSWORD });
	await otherDevice.close();
});

test("account security: add, rename, sign in with and delete a passkey", async ({
	account,
	api,
	page,
}) => {
	await useOwnClientIp(page);
	await addVirtualPasskeyDevice(page);
	await page.goto(ACCOUNT_SECURITY_PATH);
	const passkeys = page.getByRole("list", { name: "Passkeys" });
	const dialog = page.getByRole("dialog");

	await test.step("add one", async () => {
		await page.getByRole("button", { name: "Add passkey" }).click();
		await dialog.getByLabel("Name").fill("Work laptop");
		await dialog.getByLabel("Your password").fill(account.password);
		await dialog.getByRole("button", { name: "Continue" }).click();
		await expect(passkeys.getByText("Work laptop")).toBeVisible();
	});

	await test.step("rename it", async () => {
		await page.getByRole("button", { name: "Rename Work laptop" }).click();
		await dialog.getByLabel("Name").fill("Desk key");
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect(passkeys.getByText("Desk key")).toBeVisible();
	});

	await test.step("sign in with it, no password", async () => {
		await signOut(api);
		await page.goto("/login");
		await page.getByRole("button", { name: "Sign in with a passkey" }).click();
		await expect(page).not.toHaveURL(LOGIN_PAGE);
		expect((await freshSession(api))?.user.email).toBe(account.email);
	});

	await test.step("delete it: it no longer signs in", async () => {
		await page.goto(ACCOUNT_SECURITY_PATH);
		await page.getByRole("button", { name: "Delete Desk key" }).click();
		await dialog.getByLabel("Your password").fill(account.password);
		await dialog.getByRole("button", { exact: true, name: "Delete" }).click();
		await expect(page.getByText("No passkeys yet.")).toBeVisible();
		await signOut(api);
		await page.goto("/login");
		await page.getByRole("button", { name: "Sign in with a passkey" }).click();
		await expect(page.getByRole("alert").first()).toBeVisible();
		expect(await freshSession(api)).toBeNull();
	});
});
