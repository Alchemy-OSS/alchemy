import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { isForgedPolarWebhook } from "@alchemy/auth/lib/payments";
import { WebhookEvent } from "@alchemy/db/models/webhook-event.model";
import { Hono } from "hono";

import { polarWebhookOnce } from "../src/lib/webhook-once";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({ models: [WebhookEvent] });

const SECRET = "polar-test-secret";
const PATH = "/api/auth/polar/webhooks";
const BODY = JSON.stringify({
	data: { id: "cus_1" },
	timestamp: new Date().toISOString(),
	type: "customer.deleted",
});

/** Standard Webhooks headers as Polar signs them (key = the secret's bytes). */
function signed(id: string, body: string, secret = SECRET): Headers {
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const signature = createHmac("sha256", Buffer.from(secret, "utf-8"))
		.update(`${id}.${timestamp}.${body}`)
		.digest("base64");
	return new Headers({
		"content-type": "application/json",
		"webhook-id": id,
		"webhook-signature": `v1,${signature}`,
		"webhook-timestamp": timestamp,
	});
}

describe("forged Polar webhooks (#89 L2)", () => {
	test("tells a signed delivery from a forged one", () => {
		expect(isForgedPolarWebhook(BODY, signed("msg_a", BODY), SECRET)).toBe(
			false
		);
		expect(
			isForgedPolarWebhook(BODY, signed("msg_a", BODY, "other"), SECRET)
		).toBe(true);
		expect(
			isForgedPolarWebhook(BODY, new Headers({ "webhook-id": "msg_a" }), SECRET)
		).toBe(true);
	});

	itMongo("a forged delivery claims no event id", async () => {
		const app = new Hono();
		let runs = 0;
		app.post(PATH, polarWebhookOnce(SECRET), async (c) => {
			runs += 1;
			// The handler still reads the whole body after the check.
			expect(await c.req.text()).toBe(BODY);
			return c.json({ ok: true }, 200);
		});
		const forged = signed("msg_real", BODY, "attacker");
		await app.request(PATH, { body: BODY, headers: forged, method: "POST" });
		expect(await WebhookEvent.countDocuments({})).toBe(0);
		const real = await app.request(PATH, {
			body: BODY,
			headers: signed("msg_real", BODY),
			method: "POST",
		});
		expect(real.status).toBe(200);
		expect(await WebhookEvent.findById("polar:msg_real").lean()).toMatchObject({
			status: "done",
		});
		expect(runs).toBe(2);
	});
});
