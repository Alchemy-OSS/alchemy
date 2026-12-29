import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { signUp } from "../../src/lib/accounts";
import { expectHealthyPage } from "../../src/lib/flow-page";
import { E2E_ADMIN_EMAILS } from "../../src/stack/env";

const ACCOUNT_PAGES = [
	{ label: "Security", path: "/account/security" },
	{ label: "API keys", path: "/account/api-keys" },
	{ label: "SFTP", path: "/account/sftp" },
	{ label: "Webhook", path: "/account/webhook" },
	{ label: "Audit log", path: "/account/audit" },
	{ label: "Data & deletion", path: "/account/data" },
] as const;

test("every account page opens from its navigation and is whole", async ({
	account: _account,
	isMobile,
	page,
	problems,
}) => {
	await page.goto("/account");
	await expect(page).toHaveURL(/\/account\/data$/);
	// From a desktop's sidebar, or from the tabs above the page on a phone.
	const nav = isMobile
		? page.getByRole("navigation", { exact: true, name: "Account" })
		: page.getByRole("complementary", { name: "App" });
	for (const { label, path } of ACCOUNT_PAGES) {
		await test.step(label, async () => {
			await nav.getByRole("link", { exact: true, name: label }).click();
			await expect(page).toHaveURL(new RegExp(`${path}$`));
			await expectHealthyPage(page, path.slice(1).replace("/", "-"), problems);
		});
	}
});

test("a failed session check never sends a signed-in user to the login page", async ({
	account: _account,
	page,
}) => {
	const visited: string[] = [];
	page.on("framenavigated", (frame) => visited.push(frame.url()));
	// The API is busy for the first two checks, as during a release.
	await page.route(
		"**/api/auth/get-session*",
		(route) => route.fulfill({ status: 503 }),
		{ times: 2 }
	);
	await page.goto("/account/security");
	await expect(
		page.getByRole("heading", { exact: true, level: 1, name: "Account" })
	).toBeVisible();
	expect(visited.filter((url) => url.includes("/login"))).toEqual([]);
});

test("signed in with no server yet: dashboard, support and wizard are whole", async ({
	account: _account,
	page,
	problems,
}) => {
	for (const path of ["/dashboard", "/support", "/deploy"]) {
		await page.goto(path);
		await expectHealthyPage(page, `new-account-${path.slice(1)}`, problems);
	}
});

test("operator pages: closed to customers, whole for an operator", async ({
	account: _account,
	api,
	isMobile,
	page,
	problems,
}) => {
	for (const path of ["/admin", "/admin/prices", "/admin/servers"]) {
		await page.goto(path);
		await expect(page.getByText("Page not found")).toBeVisible();
	}

	await api.ok("POST", "/api/auth/sign-out", {});
	await signUp(api, {
		email: isMobile ? E2E_ADMIN_EMAILS.phone : E2E_ADMIN_EMAILS.desktop,
		name: "E2E Operator",
		password: "correct-horse-battery-staple",
	});
	for (const path of ["/admin", "/admin/prices", "/admin/servers"]) {
		await page.goto(path);
		await expectHealthyPage(page, path.slice(1).replace("/", "-"), problems);
	}

	// There is time to set up the second step: the setup waits behind a button.
	await page.getByRole("button", { name: "Set it up" }).click();
	const setup = page.getByRole("heading", { name: "Set up your second step" });
	await expect(setup).toBeVisible();
	await page.getByRole("button", { name: "Not now" }).click();
	await expect(setup).toBeHidden();
	await expectHealthyPage(page, "admin-servers-again", problems);
});
