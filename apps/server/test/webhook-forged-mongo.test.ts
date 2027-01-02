import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
	isForgedPolarWebhook,
	withReadablePolarSignature,
} from "@alchemy/auth/lib/payments";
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

/** A secret made since 8 September 2026: the key is the base64 in it. */
const NEW_KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const NEW_SECRET = `whsec_${NEW_KEY.toString("base64")}`;

/** A delivery's headers; the older way, the key is the secret's own text. */
function signed(
	id: string,
	body: string,
	secret: Buffer | string = SECRET
): Headers {
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const signature = createHmac("sha256", secret)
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

describe("Polar webhooks signed the newer way (#314)", () => {
	test("get a signature that Polar's SDK 0.x can check", () => {
		const headers = signed("msg_a", BODY, NEW_KEY);
		expect(isForgedPolarWebhook(BODY, headers, NEW_SECRET)).toBe(true);
		const readable = withReadablePolarSignature(BODY, headers, NEW_SECRET);
		expect(isForgedPolarWebhook(BODY, readable, NEW_SECRET)).toBe(false);
	});

	test("one good signature among several is enough", () => {
		const headers = signed("msg_a", BODY, NEW_KEY);
		const good = headers.get("webhook-signature");
		headers.set("webhook-signature", `v1a,AAAA v1,AAAA ${good}`);
		const readable = withReadablePolarSignature(BODY, headers, NEW_SECRET);
		expect(isForgedPolarWebhook(BODY, readable, NEW_SECRET)).toBe(false);
	});

	test("a forged, changed or older delivery keeps its headers", () => {
		const forged = signed("msg_a", BODY, Buffer.from("attacker"));
		expect(withReadablePolarSignature(BODY, forged, NEW_SECRET)).toBe(forged);
		const real = signed("msg_a", BODY, NEW_KEY);
		expect(withReadablePolarSignature(`${BODY} `, real, NEW_SECRET)).toBe(real);
		const older = signed("msg_a", BODY);
		expect(withReadablePolarSignature(BODY, older, SECRET)).toBe(older);
		const bare = new Headers({ "webhook-id": "msg_a" });
		expect(withReadablePolarSignature(BODY, bare, NEW_SECRET)).toBe(bare);
	});

	test("an old delivery sent again is still refused", () => {
		const id = "msg_a";
		const timestamp = (Math.floor(Date.now() / 1000) - 3600).toString();
		const signature = createHmac("sha256", NEW_KEY)
			.update(`${id}.${timestamp}.${BODY}`)
			.digest("base64");
		const headers = new Headers({
			"webhook-id": id,
			"webhook-signature": `v1,${signature}`,
			"webhook-timestamp": timestamp,
		});
		const readable = withReadablePolarSignature(BODY, headers, NEW_SECRET);
		expect(isForgedPolarWebhook(BODY, readable, NEW_SECRET)).toBe(true);
	});

	itMongo("reach the plugin whole, and run once", async () => {
		const app = new Hono();
		let runs = 0;
		app.post(PATH, polarWebhookOnce(NEW_SECRET), async (c) => {
			runs += 1;
			const body = await c.req.raw.text();
			expect(body).toBe(BODY);
			const { headers } = c.req.raw;
			const isForged = isForgedPolarWebhook(body, headers, NEW_SECRET);
			return c.json({ ok: !isForged }, isForged ? 400 : 200);
		});
		const send = (key: Buffer) =>
			app.request(PATH, {
				body: BODY,
				headers: signed("msg_new", BODY, key),
				method: "POST",
			});
		expect((await send(Buffer.from("attacker"))).status).toBe(400);
		expect(await WebhookEvent.countDocuments({})).toBe(0);
		expect((await send(NEW_KEY)).status).toBe(200);
		expect(await (await send(NEW_KEY)).json()).toMatchObject({
			duplicate: true,
		});
		expect(runs).toBe(2);
	});
});
