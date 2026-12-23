import { expect, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { useOwnClientIp } from "../../src/lib/account-security";
import { newAccount } from "../../src/lib/accounts";
import { openAuthForm } from "../../src/lib/auth-form";
import { mailsTo, VERIFY_LINK, waitForLink } from "../../src/lib/mail";

const SHOTS_DIR = process.env.E2E_SHOTS_DIR;
const PHONE = { height: 844, width: 390 };
/** The resend button waits 30 s after each send. */
const COOLDOWN_MS = 35_000;

async function shot(page: Page, name: string) {
	if (SHOTS_DIR) {
		await page.screenshot({ fullPage: true, path: `${SHOTS_DIR}/${name}.png` });
	}
}

async function fillSignUp(
	page: Page,
	account: { email: string; name: string; password: string }
) {
	await openAuthForm(page, "/signup");
	await page.getByLabel("Name").fill(account.name);
	await page.getByLabel("Email").fill(account.email);
	await page.getByLabel("Password", { exact: true }).fill(account.password);
	await page.getByRole("checkbox", { name: /I agree to the/i }).check();
	await page.getByRole("button", { name: /create account/i }).click();
}

async function mailCount(email: string, count: number) {
	await expect
		.poll(async () => (await mailsTo(email)).length, { timeout: 20_000 })
		.toBe(count);
}

test("check your email: resend, sign up again, sign in before verifying", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await useOwnClientIp(page);
	const account = newAccount("resend");
	const checkEmail = page.getByRole("heading", { name: "Check your email" });
	const resend = page.getByRole("button", { name: /^Resend email/ });

	await test.step("sign up: one mail, resend waits, then sends another", async () => {
		await fillSignUp(page, account);
		await expect(checkEmail).toBeVisible();
		await mailCount(account.email, 1);
		await expect(resend).toBeDisabled();
		await expect(resend).toHaveText(/Resend email in \d+s/);
		await shot(page, "1-signup-check-email-cooldown");
		await expect(resend).toBeEnabled({ timeout: COOLDOWN_MS });
		await shot(page, "2-signup-check-email-ready");
		await resend.click();
		await expect(
			page.getByText("Sent. A new link is on its way.")
		).toBeVisible();
		await mailCount(account.email, 2);
		await shot(page, "3-signup-resent");
	});

	await test.step("sign up again with the same address: a new link", async () => {
		await fillSignUp(page, account);
		await expect(checkEmail).toBeVisible();
		await mailCount(account.email, 3);
	});

	await test.step("sign in before verifying: check your email, not an error", async () => {
		await openAuthForm(page, "/login");
		await page.getByLabel("Email").fill(account.email);
		await page.getByLabel("Password", { exact: true }).fill(account.password);
		await page.getByRole("button", { name: /^sign in$/i }).click();
		await expect(checkEmail).toBeVisible();
		await expect(page.getByText(/not verified yet/)).toBeVisible();
		await expect(page.getByText("Email not verified")).toHaveCount(0);
		await mailCount(account.email, 4);
		await shot(page, "4-signin-unverified");
		await page.setViewportSize(PHONE);
		await shot(page, "5-signin-unverified-phone");
	});

	await test.step("the newest link verifies and signs in", async () => {
		const link = await waitForLink(account.email, VERIFY_LINK);
		await page.goto(link);
		await expect(page).not.toHaveURL(/\/login|\/signup/);
		await shot(page, "6-verified-signed-in");
	});
});
