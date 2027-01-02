import type { GameServerDto } from "@alchemy/shared/api";
import { planInLocation } from "@alchemy/shared/location-prices";
import { formatCents, PLANS } from "@alchemy/shared/plans";
import { expect, type Page } from "@playwright/test";

import { test as base } from "../../src/fixtures";
import { OPEN_LOCATION } from "../../src/lib/locations";
import {
	createServer,
	deleteServer,
	isRunning,
	waitForServer,
} from "../../src/lib/servers";
import { API_URL, WEB_URL } from "../../src/stack/config";

const PLAN_CHANGE_TIMEOUT_MS = 180_000;
const CHECKOUT_URL = "https://checkout.example.com/trial-upgrade";
const MEDIUM_PRICE = `${formatCents(planInLocation(PLANS.ember, OPEN_LOCATION).priceMonthlyCents)}/mo`;

const test = base.extend<{ trialServer: GameServerDto }>({
	trialServer: async ({ account: _account, api }, use) => {
		const { id } = await createServer(api, { trial: true });
		const running = await waitForServer(api, id, isRunning, "running");
		await use(running as GameServerDto);
		await deleteServer(api, id);
	},
});

/**
 * The stack runs without billing. The page is told that plans are paid by the
 * month, and the plan change is answered as the API does for a trial then:
 * pay first. Nothing else is made up, and no request reaches Polar.
 */
async function sellPlansByTheMonth(
	page: Page,
	serverId: string
): Promise<unknown[]> {
	const chosen: unknown[] = [];
	await page.route(
		(url) => url.origin === API_URL && url.pathname === "/api/catalog",
		async (route) => {
			const response = await route.fetch();
			await route.fulfill({
				json: { ...(await response.json()), billingMode: "subscription" },
				response,
			});
		}
	);
	await page.route(
		`${API_URL}/api/servers/${serverId}/plan`,
		async (route) => {
			chosen.push(route.request().postDataJSON());
			await route.fulfill({
				headers: {
					"access-control-allow-credentials": "true",
					"access-control-allow-origin": WEB_URL,
				},
				json: {
					error: {
						code: "checkout_required",
						details: { checkoutUrl: CHECKOUT_URL, planId: "ember" },
						message: "Complete the checkout to upgrade from the free trial",
					},
				},
				status: 402,
			});
		}
	);
	await page.route(CHECKOUT_URL, (route) =>
		route.fulfill({
			body: "<!doctype html><title>Checkout</title><h1>Checkout page</h1>",
			contentType: "text/html",
		})
	);
	return chosen;
}

/** The page after the checkout asked the API for the server once more. */
async function nextPoll(page: Page, serverId: string): Promise<void> {
	await page.waitForResponse(
		(response) =>
			response.request().method() === "GET" &&
			new URL(response.url()).pathname === `/api/servers/${serverId}`
	);
}

test("trial upgrade: the price and the checkout are announced, and the page after it waits for the payment", async ({
	api,
	page,
	trialServer: server,
}) => {
	test.setTimeout(PLAN_CHANGE_TIMEOUT_MS + 180_000);
	expect(server.trial).toBeTruthy();
	const chosen = await sellPlansByTheMonth(page, server.id);

	await test.step("the Plan card shows the price before the payment (#275)", async () => {
		await page.goto(`${WEB_URL}/servers/${server.id}/settings`);
		const medium = page.getByRole("button", { name: /^Medium/ }).first();
		await expect(medium).toContainText(MEDIUM_PRICE);
		await expect(page.getByText(/Nothing to pay/)).toHaveCount(0);
		await medium.click();
		await page.getByRole("button", { name: "Change to Medium" }).click();
		const dialog = page.getByRole("alertdialog");
		await expect(dialog).toContainText(`Medium costs ${MEDIUM_PRICE}.`);
		await expect(dialog).toContainText("You pay on the checkout page first.");
		await expect(
			dialog.getByRole("button", { name: "Change plan" })
		).toHaveCount(0);
		await dialog.getByRole("button", { name: "Continue to checkout" }).click();
		await expect(
			page.getByRole("heading", { name: "Checkout page" })
		).toBeVisible();
		expect(chosen).toEqual([expect.objectContaining({ planId: "ember" })]);
	});

	const wrong = page.getByRole("heading", { name: "Your server is ready" });
	await test.step("back from it, the page waits for the payment (#276)", async () => {
		await page.goto(`${WEB_URL}/success?serverId=${server.id}`);
		const waiting = page.getByRole("heading", {
			name: "Confirming your payment…",
		});
		await expect(waiting).toBeVisible();
		// It keeps asking while the trial still runs, and says nothing else.
		await nextPoll(page, server.id);
		await nextPoll(page, server.id);
		await expect(waiting).toBeVisible();
		await expect(wrong).toHaveCount(0);
	});

	await test.step("once paid, it says that the plan is on (#276)", async () => {
		// What the payment does: the trial ends and the server moves. Without
		// billing the API does both at once.
		await api.ok("POST", `/api/servers/${server.id}/plan`, {
			planId: "ember",
		});
		await expect(
			page.getByRole("heading", { name: "Your plan is on" })
		).toBeVisible({ timeout: PLAN_CHANGE_TIMEOUT_MS });
		await expect(page.getByText(/the server is on Medium/)).toBeVisible();
		await expect(wrong).toHaveCount(0);
	});
});
