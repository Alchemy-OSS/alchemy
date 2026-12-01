import {
	formatCents,
	LOCATION_LIST,
	PLANS,
	planPricesIn,
} from "@alchemy/shared/plans";
import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { createServer } from "../../src/lib/servers";

test("every region sells: creates outside Europe are accepted", async ({
	account: _account,
	api,
}) => {
	for (const location of ["ash", "hil", "sin"] as const) {
		const server = await createServer(api, {
			location,
			name: `e2e-${location}`,
		});
		expect(server.location).toBe(location);
		await api.delete(`/api/servers/${server.id}`);
	}
});

test("the region step offers all six regions, each with its own price", async ({
	account: _account,
	page,
}) => {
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
	for (const location of LOCATION_LIST) {
		await expect(
			page.getByRole("radio", { name: new RegExp(location.city) })
		).toBeEnabled();
	}
	const ashburnPrice = formatCents(
		planPricesIn(PLANS.spark, "ash").priceMonthlyCents
	);
	await expect(
		page.getByRole("radio", { name: /Ashburn/ }).locator("..")
	).toContainText(ashburnPrice);
});
