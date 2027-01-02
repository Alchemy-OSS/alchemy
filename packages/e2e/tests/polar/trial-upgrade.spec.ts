import type { GameServerDto } from "@alchemy/shared/api";
import { planInLocation } from "@alchemy/shared/location-prices";
import { formatCents, PLANS } from "@alchemy/shared/plans";
import { expect } from "@playwright/test";
import { ObjectId } from "mongodb";

import { withDb } from "../../src/lib/db";
import { OPEN_LOCATION } from "../../src/lib/locations";
import { createServer, isRunning, waitForServer } from "../../src/lib/servers";
import { expectPolarPage, pay } from "../../src/polar/checkout-page";
import { readDeliveries, readSetup } from "../../src/polar/run";
import {
	test as base,
	PLAN_CHANGE_TIMEOUT_MS,
	replay,
	serverRecord,
	upgradeCheckout,
	WEBHOOK_TIMEOUT_MS,
} from "../../src/polar/scenario";
import { WEB_URL } from "../../src/stack/config";

const DAY_MS = 86_400_000;
const MEDIUM_CENTS = planInLocation(
	PLANS.ember,
	OPEN_LOCATION
).priceMonthlyCents;
const MEDIUM_PRICE = `${formatCents(MEDIUM_CENTS)}/mo`;

const test = base.extend<{ trialServer: GameServerDto }>({
	trialServer: async ({ account: _account, api }, use) => {
		const { id } = await createServer(api, { trial: true });
		const running = await waitForServer(api, id, isRunning, "running");
		await use(running as GameServerDto);
	},
});

test("a trial upgrade names its price, waits for the payment and then moves the server (#275, #276)", async ({
	api,
	context,
	page,
	polar,
	trialServer: { id },
}, testInfo) => {
	await page.goto(`${WEB_URL}/servers/${id}/settings`);
	const medium = page.getByRole("button", { name: /^Medium/ }).first();
	await expect(medium).toContainText(MEDIUM_PRICE);
	await medium.click();
	await page.getByRole("button", { name: "Change to Medium" }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog).toContainText(`Medium costs ${MEDIUM_PRICE}.`);
	await dialog.getByRole("button", { name: "Continue to checkout" }).click();
	await expectPolarPage(page);

	const second = await context.newPage();
	await test.step("unpaid, our page waits and the trial goes on", async () => {
		await second.goto(`${WEB_URL}/success?serverId=${id}`);
		const waiting = second.getByRole("heading", {
			name: "Confirming your payment…",
		});
		await expect(waiting).toBeVisible();
		await second.waitForTimeout(10_000);
		await expect(waiting).toBeVisible();
		const server = await api.server(id);
		expect(server?.planId).toBe("spark");
		expect(server?.trial).toBeTruthy();
		await second.close();
	});

	await pay(page, polar);
	await expect(
		page.getByRole("heading", { name: "Your plan is on" })
	).toBeVisible({ timeout: WEBHOOK_TIMEOUT_MS + PLAN_CHANGE_TIMEOUT_MS });
	await expect(page.getByText(/the server is on Medium/)).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("upgraded.png") });

	const server = await waitForServer(
		api,
		id,
		isRunning,
		"running",
		PLAN_CHANGE_TIMEOUT_MS
	);
	expect(server?.planId).toBe("ember");
	expect(server?.trial).toBeFalsy();
	const subscription = await polar.subscription(id);
	expect(subscription).toMatchObject({
		metadata: { planId: "ember", serverId: id },
		product_id: readSetup().products.ember,
		status: "active",
	});
	expect(server?.billing.subscriptionId).toBe(subscription.id);
	const [order, ...moreOrders] = await polar.orders(subscription.id);
	expect(moreOrders).toEqual([]);
	expect(order?.paid).toBe(true);
	// Tax may come on top.
	expect(order?.total_amount).toBeGreaterThanOrEqual(MEDIUM_CENTS);
});

test("a paid upgrade that still waits does not undo a plan chosen later (#277)", async ({
	api,
	page,
	polar,
	trialServer: server,
}) => {
	const { id } = server;
	await page.goto(await upgradeCheckout(api, server, "ember"));
	// A job that never starts keeps the server busy, so the upgrade has to wait.
	const jobId = new ObjectId();
	await withDb((db) =>
		db.collection("provision_job").insertOne({
			_id: jobId,
			action: "wake",
			attempts: 0,
			context: null,
			createdAt: new Date(),
			lockedAt: null,
			lockedBy: null,
			maxAttempts: 1,
			priority: 2,
			runAfter: new Date(Date.now() + DAY_MS),
			scope: null,
			serverId: new ObjectId(id),
			startedAt: null,
			status: "queued",
			updatedAt: new Date(),
		})
	);
	await pay(page, polar);
	await expect
		.poll(async () => (await serverRecord(id)).billing.pendingUpgradePlanId, {
			message: "the paid upgrade waits",
			timeout: WEBHOOK_TIMEOUT_MS,
		})
		.toBe("ember");
	const { id: subscriptionId } = await polar.subscription(id);
	// Both events of the payment are through, so neither moves it from here on.
	await expect
		.poll(
			() =>
				readDeliveries()
					.filter((delivery) => delivery.subscriptionId === subscriptionId)
					.map(({ type }) => type),
			{ timeout: WEBHOOK_TIMEOUT_MS }
		)
		.toEqual(expect.arrayContaining(["order.paid", "subscription.active"]));
	expect((await serverRecord(id)).planId).toBe("spark");

	await withDb((db) =>
		db.collection("provision_job").deleteOne({ _id: jobId })
	);
	await api.ok("POST", `/api/servers/${id}/plan`, { planId: "blaze" });
	expect((await serverRecord(id)).billing.pendingUpgradePlanId).toBeFalsy();
	const onLarge = (current: GameServerDto | null) =>
		current?.planId === "blaze" && isRunning(current);
	await waitForServer(
		api,
		id,
		onLarge,
		"runs on Large",
		PLAN_CHANGE_TIMEOUT_MS
	);

	// The payment for Medium is reported once more: still Large.
	await replay(
		polar,
		(delivery) =>
			delivery.subscriptionId === subscriptionId &&
			delivery.type === "order.paid"
	);
	const record = await serverRecord(id);
	expect(record.planId).toBe("blaze");
	expect(record.billing).toMatchObject({ subscriptionId });
	expect(record.billing.pendingUpgradePlanId).toBeFalsy();
	expect(await polar.subscription(id)).toMatchObject({
		product_id: readSetup().products.blaze,
		status: "active",
	});
});
