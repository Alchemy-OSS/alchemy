import { LEGAL_DOCUMENT_IDS } from "@alchemy/shared/legal";
import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { expectHealthyPage } from "../../src/lib/flow-page";

const PUBLIC_PAGES = [
	["home", "/"],
	["pricing", "/pricing"],
	["games", "/games"],
	["game", "/games/minecraft-java"],
	["deploy", "/deploy"],
	["login", "/login"],
	["signup", "/signup"],
	["forgot-password", "/forgot-password"],
	["support", "/support"],
	["status", "/status"],
	["brand", "/brand"],
] as const;

for (const [name, path] of PUBLIC_PAGES) {
	test(`signed out: ${path} is whole`, async ({ page, problems }) => {
		const response = await page.goto(path);
		expect(response?.status()).toBe(200);
		await expectHealthyPage(page, name, problems);
	});
}

test("signed out: every legal document is whole", async ({
	page,
	problems,
}) => {
	for (const id of LEGAL_DOCUMENT_IDS) {
		const response = await page.goto(`/legal/${id}`);
		expect(response?.status()).toBe(200);
		await expectHealthyPage(page, `legal-${id}`, problems);
	}
});

test("an unknown address and an unknown status page say so, with a way back", async ({
	page,
}) => {
	for (const path of ["/no-such-page", "/s/no-such-server"]) {
		const response = await page.goto(path);
		expect(response?.status()).toBe(404);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(
			page.getByRole("main").getByRole("link").first()
		).toBeVisible();
	}
});
