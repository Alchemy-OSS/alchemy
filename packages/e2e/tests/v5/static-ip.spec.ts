import { GameServerDtoSchema, hasStaticIp } from "@alchemy/shared/api";
import { expect } from "@playwright/test";
import { ObjectId } from "mongodb";

import { test } from "../../src/fixtures";
import { withDb } from "../../src/lib/db";
import { OPEN_LOCATION } from "../../src/lib/locations";

test("without the static IP add-on: no auto-wake, and the address may change", async ({
	api,
	page,
	server,
	serverUrl,
}) => {
	expect(server.staticIp).toBe(false);
	expect(hasStaticIp(server)).toBe(false);

	const wake = await api.patch(`/api/servers/${server.id}`, {
		autoWake: { enabled: true },
	});
	expect(wake.status).toBe(409);
	expect(JSON.stringify(wake.json)).toContain("static_ip_required");

	await page.goto(serverUrl);
	await expect(
		page.getByText(/the address may change when the server wakes/).first()
	).toBeVisible();
});

test("adding the static IP in settings enables auto-wake; removing it turns auto-wake off", async ({
	api,
	page,
	server,
	serverUrl,
}) => {
	await page.goto(`${serverUrl}/settings`);
	await page.getByRole("button", { name: "Add static IP" }).click();
	await page
		.getByRole("alertdialog")
		.getByRole("button", { name: "Add static IP" })
		.click();
	await expect
		.poll(async () => (await api.server(server.id))?.staticIp, {
			message: "staticIp turned on",
		})
		.toBe(true);

	const enabled = GameServerDtoSchema.parse(
		await api.ok("PATCH", `/api/servers/${server.id}`, {
			autoWake: { enabled: true },
		})
	);
	expect(enabled.autoWake?.enabled).toBe(true);

	const removed = GameServerDtoSchema.parse(
		await api.ok("PATCH", `/api/servers/${server.id}`, { staticIp: false })
	);
	expect(removed.staticIp).toBe(false);
	expect(removed.autoWake?.enabled ?? false).toBe(false);
});

test("a Static IP requested under the old second checkout no longer waits for one", async ({
	api,
	page,
	server,
	serverUrl,
}) => {
	// Add-ons are on the server's own bill now: a request left from the
	// old second checkout is not shown as pending, and switching the add-on
	// on in settings applies it directly (the e2e stack runs without billing).
	await withDb((db) =>
		db
			.collection("game_server")
			.updateOne(
				{ _id: new ObjectId(server.id) },
				{ $set: { "billing.staticIpRequested": true, staticIp: false } }
			)
	);
	expect((await api.server(server.id))?.staticIpPending).toBeUndefined();

	await page.goto(`/success?serverId=${server.id}`);
	await expect(page.getByText(/Next step: Static IP/)).toHaveCount(0);

	await page.goto(`${serverUrl}/settings`);
	await expect(
		page.getByRole("button", { name: "Complete Static IP checkout" })
	).toHaveCount(0);
	const added = GameServerDtoSchema.parse(
		await api.ok("PATCH", `/api/servers/${server.id}`, { staticIp: true })
	);
	expect(added.staticIp).toBe(true);
});

test("trial servers never get a static IP", async ({
	account: _account,
	api,
}) => {
	const refused = await api.post("/api/servers", {
		acceptEula: true,
		gameId: "minecraft-java",
		location: OPEN_LOCATION,
		name: "e2e-trial-static",
		planId: "spark",
		staticIp: true,
		trial: true,
	});
	expect(refused.status).toBe(409);
	expect(JSON.stringify(refused.json)).toContain("static_ip_unavailable");
});
