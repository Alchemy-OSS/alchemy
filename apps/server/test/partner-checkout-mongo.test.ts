import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	CHECKOUT,
	operator,
	PAID_CREATE,
	PARTNER_PATH,
	PARTNER_SCOPE,
	PERIOD_END,
	partnerWorld,
} from "./helpers/partner-world";

/**
 * #105: an operator's partner key opens a checkout for an outside customer.
 * The server is the platform's and deploys once Polar reports the payment
 * of the checkout made for it, whoever paid.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ProvisionJob, UnpaidInvoice],
});

const WIDE_KEY: ApiKeyScope = {
	ownerKey: true,
	permissions: [...PERMISSIONS],
	serverIds: "*",
};

const nothingMade = async () =>
	expect(await GameServer.countDocuments({})).toBe(0);

describe("who may open a partner checkout", () => {
	itMongo("only an operator can make the key", async () => {
		const w = partnerWorld();
		const customer = await createUser("customer");
		expect((await w.mint(customer, PARTNER_SCOPE)).status).toBe(403);
		const wide = { ...PARTNER_SCOPE, serverIds: "*" as const };
		expect((await w.mint(await operator(), wide)).status).toBe(400);
	});

	itMongo("a session and every other key are refused", async () => {
		const w = partnerWorld();
		const ops = await operator();
		expect(
			(await w.t.request(ops, "POST", PARTNER_PATH, CHECKOUT)).status
		).toBe(403);
		const { key } = await w.key(ops, WIDE_KEY);
		const refused = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(refused.status).toBe(403);
		await nothingMade();
	});

	itMongo("the key opens no other create or operator route", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		const normal = await w.call(key, "POST", "/api/servers", PAID_CREATE);
		expect(normal.status).toBe(403);
		const admin = await w.call(key, "GET", "/api/admin/servers/options");
		expect(admin.status).toBe(403);
		await nothingMade();
	});

	itMongo("it stops when its owner is no operator any more", async () => {
		const { key } = await partnerWorld().key(await operator());
		const later = partnerWorld({ adminEmails: new Set() });
		const refused = await later.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(refused.status).toBe(403);
		await nothingMade();
	});
});

describe("a partner checkout", () => {
	itMongo("names the customer and returns to the platform", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const { apiKey, key } = await w.key(ops);
		const made = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(made.status).toBe(201);
		expect(made.body.checkoutUrl).toBe("https://polar.test/chk_1");
		expect(made.body.server).toMatchObject({
			externalRef: "order-42",
			status: "pending_payment",
		});
		expect(JSON.stringify(made.body)).not.toContain("buyer@example.test");
		const id = made.body.server?.id ?? "";
		expect(w.polar.created).toHaveLength(1);
		const [checkout] = w.polar.created;
		expect(checkout).toMatchObject({
			customerEmail: "buyer@example.test",
			products: ["prod_ember"],
			returnUrl: "https://shop.test/cart",
			successUrl: `https://shop.test/done?order=42&serverId=${id}`,
		});
		expect(checkout).not.toHaveProperty("externalCustomerId");
		const stored = await GameServer.findById(id).lean().exec();
		expect(stored?.userId).toBe(ops.id);
		expect(stored?.partner?.keyId).toBe(apiKey.id);
		expect(stored?.billing.checkoutId).toBe("chk_1");
		expect(await ProvisionJob.countDocuments({})).toBe(0);
	});

	itMongo("refuses a return address off the allow-list", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		for (const url of [
			"http://shop.test/done",
			"https://evil.test/done",
			"https://shop.test.evil.test/done",
			"https://shop.test@evil.test/",
			"https://shop.test:8443/done",
		]) {
			for (const field of ["successUrl", "cancelUrl"]) {
				const body = { ...CHECKOUT, [field]: url };
				const refused = await w.call(key, "POST", PARTNER_PATH, body);
				expect(refused.status).toBe(400);
			}
		}
		expect(w.polar.created).toHaveLength(0);
		await nothingMade();
	});

	itMongo("refuses a bad reference or email", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		for (const bad of [
			{ externalRef: "a b" },
			{ externalRef: "x".repeat(129) },
			{ customerEmail: "nobody" },
			{ trial: true },
		]) {
			const body = { ...CHECKOUT, ...bad };
			expect((await w.call(key, "POST", PARTNER_PATH, body)).status).toBe(400);
		}
		await nothingMade();
	});

	itMongo("repeats with the same Idempotency-Key", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const { key } = await w.key(ops);
		const once = { "Idempotency-Key": "order-42-try" };
		const first = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		const again = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		expect([first.status, again.status]).toEqual([201, 200]);
		expect(again.body.server?.id).toBe(first.body.server?.id ?? "");
		expect(again.body.checkoutUrl).toBe("https://polar.test/chk_1");
		expect(w.polar.created).toHaveLength(1);
		const other = await w.key(ops);
		const taken = await w.call(other.key, "POST", PARTNER_PATH, CHECKOUT, once);
		expect(taken.status).toBe(409);
		expect(taken.body.error?.code).toBe("idempotency_key_used");
	});

	itMongo("refuses a used Idempotency-Key with another body", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		const once = { "Idempotency-Key": "order-42-try" };
		await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		const body = { ...CHECKOUT, customerEmail: "other@example.test" };
		const refused = await w.call(key, "POST", PARTNER_PATH, body, once);
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("idempotency_conflict");
		expect(w.polar.created).toHaveLength(1);
		expect(await GameServer.countDocuments({})).toBe(1);
	});

	itMongo("a repeat makes no second checkout while Polar is down", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		const once = { "Idempotency-Key": "order-42-try" };
		await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		w.polar.lookupFails = true;
		const down = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		expect(down.status).toBe(502);
		expect(down.body.error?.code).toBe("billing_failed");
		expect(w.polar.created).toHaveLength(1);
		w.polar.lookupFails = false;
		const again = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		expect(again.body.checkoutUrl).toBe("https://polar.test/chk_1");
	});

	itMongo("a repeat after the payment opens no checkout", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator());
		const once = { "Idempotency-Key": "order-42-try" };
		const made = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		await w.pay(made.body.server?.id ?? "");
		const again = await w.call(key, "POST", PARTNER_PATH, CHECKOUT, once);
		expect(again.status).toBe(200);
		expect(again.body.checkoutUrl).toBeNull();
		expect(w.polar.created).toHaveLength(1);
	});

	itMongo("is refused while starts are paused", async () => {
		const { key } = await partnerWorld().key(await operator());
		const w = partnerWorld({ startsPaused: true });
		const refused = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(refused.status).toBe(503);
		expect(refused.body.error?.code).toBe("starts_paused");
		await nothingMade();
	});

	itMongo("needs monthly billing", async () => {
		const w = partnerWorld({}, "disabled");
		const { key } = await w.key(await operator());
		const refused = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("billing_disabled");
		await nothingMade();
	});
});

/** A server a partner checkout made, not paid yet. */
async function sold() {
	const w = partnerWorld();
	const ops = await operator();
	const { key } = await w.key(ops);
	/** Another partner key of the same operator. */
	const secondKey = async () => (await w.key(ops)).key;
	const made = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
	expect(made.status).toBe(201);
	const id = made.body.server?.id ?? "";
	const status = async () =>
		(await GameServer.findById(id).lean().exec())?.status;
	return { ...w, id, key, ops, secondKey, status };
}

describe("the payment of a partner checkout", () => {
	itMongo("deploys the server, whoever the customer is", async () => {
		const w = await sold();
		// The buyer may even have an Alchemy account of their own.
		await w.pay(w.id, { customer: { externalId: "someone-else" } });
		expect(await w.status()).toBe("queued");
		expect(
			await ProvisionJob.countDocuments({ action: "deploy", serverId: w.id })
		).toBe(1);
		const stored = await GameServer.findById(w.id).lean().exec();
		expect(stored?.userId).toBe(w.ops.id);
		expect(stored?.billing).toMatchObject({
			polarCustomerId: "cus_buyer",
			subscriptionId: "sub_1",
		});
	});

	itMongo("of another checkout or product binds nothing", async () => {
		const w = await sold();
		await w.pay(w.id, { checkoutId: "chk_foreign" });
		await w.pay(w.id, { checkoutId: null });
		await w.pay(w.id, { productId: "prod_blaze" });
		expect(await w.status()).toBe("pending_payment");
		expect(await ProvisionJob.countDocuments({})).toBe(0);
	});

	itMongo("a foreign payer still never pays a normal server", async () => {
		const w = partnerWorld();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			billing: { checkoutId: "chk_1", mode: "subscription" },
			planId: "ember",
			status: "pending_payment",
		});
		await w.pay(server._id.toString());
		const stored = await GameServer.findById(server._id).lean().exec();
		expect(stored?.status).toBe("pending_payment");
	});

	itMongo("that fails later leaves the platform's account clear", async () => {
		const w = await sold();
		await w.pay(w.id);
		w.polar.status = "past_due";
		await w.t.deps.billing.webhookHandlers().onSubscriptionUpdated?.({
			data: { id: "sub_1", metadata: {}, status: "past_due" },
		} as never);
		// `status` follows once the queued hibernation has run.
		const stored = await GameServer.findById(w.id).lean().exec();
		expect(stored?.suspendedAt).toBeInstanceOf(Date);
		expect(stored?.desiredState).toBe("hibernated");
		expect(await UnpaidInvoice.countDocuments({})).toBe(0);
	});
});

describe("cancel and resume with the partner key", () => {
	itMongo("switches the renewal and may be repeated", async () => {
		const w = await sold();
		await w.pay(w.id);
		const path = `${PARTNER_PATH}/${w.id}`;
		for (const [action, cancelAtPeriodEnd] of [
			["cancel", true],
			["cancel", true],
			["resume", false],
		] as const) {
			const answer = await w.call(w.key, "POST", `${path}/${action}`);
			expect(answer.status).toBe(200);
			expect(answer.body).toMatchObject({
				cancelAtPeriodEnd,
				currentPeriodEnd: PERIOD_END.toISOString(),
				serverId: w.id,
			});
		}
		expect(w.polar.updates).toEqual([true, false]);
	});

	itMongo("answers 409 before the payment and after the end", async () => {
		const w = await sold();
		const path = `${PARTNER_PATH}/${w.id}/cancel`;
		const early = await w.call(w.key, "POST", path);
		expect(early.status).toBe(409);
		await w.pay(w.id);
		w.polar.status = "canceled";
		const late = await w.call(w.key, "POST", path);
		expect(late.status).toBe(409);
		expect(late.body.error?.code).toBe("subscription_ended");
		expect(w.polar.updates).toEqual([]);
	});

	itMongo("reaches only the servers the key created", async () => {
		const w = await sold();
		await w.pay(w.id);
		const stranger = await createUser("stranger");
		const paid = {
			billing: { mode: "subscription" as const, subscriptionId: "sub_9" },
		};
		const theirs = await createGameServer(stranger.id, paid);
		const own = await createGameServer(w.ops.id, paid);
		for (const server of [theirs, own]) {
			const path = `${PARTNER_PATH}/${server._id}/cancel`;
			expect((await w.call(w.key, "POST", path)).status).toBe(404);
			const read = `/api/servers/${server._id}`;
			expect((await w.call(w.key, "GET", read)).status).toBe(404);
		}
		expect((await w.call(w.key, "GET", `/api/servers/${w.id}`)).status).toBe(
			200
		);
		const second = await w.secondKey();
		for (const action of ["cancel", "resume"]) {
			const path = `${PARTNER_PATH}/${w.id}/${action}`;
			expect((await w.call(second, "POST", path)).status).toBe(404);
		}
		expect(w.polar.updates).toEqual([]);
	});

	itMongo("the platform cannot change what the customer pays", async () => {
		const w = await sold();
		await w.pay(w.id);
		// Deployed: no job is left that would refuse the change first.
		await ProvisionJob.deleteMany({ serverId: w.id });
		await GameServer.updateOne({ _id: w.id }, { $set: { status: "active" } });
		const refused = await w.t.request(
			w.ops,
			"POST",
			`/api/servers/${w.id}/plan`,
			{ planId: "blaze" }
		);
		expect(refused.status).toBe(409);
		const { error } = (await refused.json()) as { error: { code: string } };
		expect(error.code).toBe("partner_server");
	});
});
