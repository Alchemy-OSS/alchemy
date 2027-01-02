import {
	CreateServerResponseSchema,
	type GameServerDto,
} from "@alchemy/shared/api";
import { expect } from "@playwright/test";
import { type Db, ObjectId } from "mongodb";
import { z } from "zod";

import { test as base } from "../fixtures";
import type { Api } from "../lib/api";
import { withDb } from "../lib/db";
import { OPEN_LOCATION } from "../lib/locations";
import { PolarSandbox } from "./api";
import { type Delivery, readDeliveries } from "./run";

/** Polar's webhook, its queue and our answer to it. */
export const WEBHOOK_TIMEOUT_MS = 180_000;
/** A plan change starts the server again on another machine. */
export const PLAN_CHANGE_TIMEOUT_MS = 180_000;

const OK = 200;
const CREATED = 201;
const CHECKOUT_REQUIRED = 402;

/** An account per test: Polar allows each customer one subscription. */
export const test = base.extend<{ polar: PolarSandbox }>({
	polar: async ({ context: _context }, use) => {
		await use(new PolarSandbox());
	},
});

/** A server that waits for its payment, and the page to pay it on. */
export async function createPaidServer(
	api: Api,
	planId: string
): Promise<{ checkoutUrl: string; id: string }> {
	const response = await api.post("/api/servers", {
		acceptEula: true,
		gameId: "minecraft-java",
		location: OPEN_LOCATION,
		name: "e2e-polar",
		planId,
	});
	expect(response.status, "create a paid server").toBe(CREATED);
	const { checkoutUrl, server } = CreateServerResponseSchema.parse(
		response.json
	);
	expect(checkoutUrl, "a checkout to pay").toBeTruthy();
	return { checkoutUrl: checkoutUrl ?? "", id: server.id };
}

const CheckoutRequiredSchema = z.object({
	error: z.object({ details: z.object({ checkoutUrl: z.string() }) }),
});

/** The checkout the owner of a trial server gets for a bigger plan. */
export async function upgradeCheckout(
	api: Api,
	server: GameServerDto,
	planId: string
): Promise<string> {
	const response = await api.post(`/api/servers/${server.id}/plan`, { planId });
	expect(response.status, "the upgrade is paid first").toBe(CHECKOUT_REQUIRED);
	return CheckoutRequiredSchema.parse(response.json).error.details.checkoutUrl;
}

const ServerRecordSchema = z.object({
	billing: z.object({
		endingSubscriptionId: z.string().nullish(),
		pendingUpgradePlanId: z.string().nullish(),
		subscriptionId: z.string().nullish(),
	}),
	planId: z.string(),
});

/** What the database holds: some of it is in no answer of the API. */
export async function serverRecord(
	id: string
): Promise<z.infer<typeof ServerRecordSchema>> {
	return ServerRecordSchema.parse(
		await withDb((db) =>
			db.collection("game_server").findOne({ _id: new ObjectId(id) })
		)
	);
}

const webhookEvents = (db: Db) =>
	db.collection<{ _id: string; status: string }>("webhook_events");

/**
 * Polar sends an event once more and our handlers run for it. Their row of the
 * first time goes first: without that the repeat is only answered.
 */
export async function replay(
	polar: PolarSandbox,
	wanted: (delivery: Delivery) => boolean
): Promise<void> {
	const original = readDeliveries().find(
		(delivery) => delivery.answer === OK && wanted(delivery)
	);
	if (!original) {
		throw new Error("no such webhook has arrived, so none can be sent again");
	}
	const { eventId } = original;
	const arrivals = () =>
		readDeliveries().filter(
			(delivery) => delivery.eventId === eventId && delivery.answer === OK
		).length;
	const before = arrivals();
	const row = `polar:${eventId}`;
	await withDb((db) => webhookEvents(db).deleteOne({ _id: row }));
	await polar.redeliver(eventId);
	await expect
		.poll(arrivals, {
			message: `${original.type} arrives again`,
			timeout: WEBHOOK_TIMEOUT_MS,
		})
		.toBeGreaterThan(before);
	const handled = await withDb((db) => webhookEvents(db).findOne({ _id: row }));
	expect(handled?.status, "its handlers ran again").toBe("done");
}
