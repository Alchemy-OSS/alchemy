import { JoinWaitlistResponseSchema } from "@alchemy/shared/availability";
import { MINECRAFT_EULA } from "@alchemy/shared/game-eula";
import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { uniqueEmail } from "../../src/lib/accounts";
import { createServer } from "../../src/lib/servers";

test("Minecraft create is refused without the EULA; acceptance is stored", async ({
	account: _account,
	api,
	page,
}) => {
	const refused = await api.post("/api/servers", {
		gameId: "minecraft-java",
		location: "fsn1",
		name: "e2e-no-eula",
		planId: "spark",
	});
	expect(refused.status).toBe(400);
	expect(JSON.stringify(refused.json)).toContain("eula_required");

	await test.step("the wizard will not deploy until the EULA box is ticked", async () => {
		await page.goto("/deploy");
		await page
			.getByRole("radio", { name: /Minecraft: Java/ })
			.check({ force: true });
		await page
			.getByRole("button", { name: /Continue/ })
			.first()
			.click();
		await page
			.getByRole("radio")
			.and(page.locator('[value="spark"]'))
			.check({ force: true });
		await page
			.getByRole("button", { name: /Continue/ })
			.first()
			.click();
		await page
			.getByRole("radio", { name: /Falkenstein/ })
			.check({ force: true });
		await page
			.getByRole("button", { name: /Continue/ })
			.first()
			.click();
		await page.getByLabel("Server name").fill("e2e-eula");
		const eula = page.getByRole("checkbox", {
			name: /Minecraft End User License Agreement/,
		});
		await expect(
			page.getByRole("link", { name: /End User License Agreement/ })
		).toHaveAttribute("href", MINECRAFT_EULA.url);
		await page
			.getByRole("button", { name: /Deploy server/ })
			.last()
			.click();
		await expect(
			page.getByRole("alert").filter({ hasText: /license agreement/i })
		).toBeVisible();
		await expect(page).toHaveURL(/\/deploy/);
		await eula.check();
	});

	const server = await createServer(api, { name: "e2e-eula-api" });
	expect(server.eula?.required).toBe(false);
	expect(server.eula?.acceptedAt).toBeTruthy();
	expect(server.eula?.url).toBe(MINECRAFT_EULA.url);
	await api.delete(`/api/servers/${server.id}`);
});

test("only Europe is offered: closed regions are not shown, sold, or waitlisted", async ({
	account: _account,
	api,
	page,
}) => {
	const refused = await api.post("/api/servers", {
		acceptEula: true,
		gameId: "minecraft-java",
		location: "ash",
		name: "e2e-ashburn",
		planId: "spark",
	});
	expect(refused.status).toBe(409);
	expect(JSON.stringify(refused.json)).toContain("region_closed");
	expect(JSON.stringify(refused.json)).not.toMatch(/waitlist|not open yet/i);

	const closedWaitlist = await api.post("/api/waitlist", {
		email: uniqueEmail("waitlist-closed"),
		location: "ash",
		planId: "spark",
		reason: "sold_out",
	});
	expect(closedWaitlist.status).toBe(400);

	const soldOutWaitlist = await api.post("/api/waitlist", {
		email: uniqueEmail("waitlist-api"),
		location: "fsn1",
		planId: "spark",
		reason: "sold_out",
	});
	expect(soldOutWaitlist.status).toBe(200);
	JoinWaitlistResponseSchema.parse(soldOutWaitlist.json);

	await page.goto("/deploy");
	await page
		.getByRole("radio", { name: /Minecraft: Java/ })
		.check({ force: true });
	await page
		.getByRole("button", { name: /Continue/ })
		.first()
		.click();
	await page
		.getByRole("radio")
		.and(page.locator('[value="spark"]'))
		.check({ force: true });
	await page
		.getByRole("button", { name: /Continue/ })
		.first()
		.click();
	await expect(page.getByRole("radio", { name: /Falkenstein/ })).toBeVisible();
	await expect(page.getByText(/coming soon/i)).toHaveCount(0);
	await expect(page.getByText(/Ashburn|Hillsboro|Singapore/)).toHaveCount(0);
	await expect(page.getByRole("button", { name: /Notify me/ })).toHaveCount(0);
});
