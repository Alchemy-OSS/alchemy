import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { ACCOUNT_WEBHOOK_MAX_ATTEMPTS } from "@alchemy/shared/account-webhook";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { accountWebhookBackoffMs } from "../src/notifications/account-events";
import {
	HOOK_URL,
	signedWith,
	tomorrow,
	WEBHOOK_PATH,
	waitingEvents,
	webhookWorld,
} from "./helpers/account-webhook-world";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { operator, partnerWorld } from "./helpers/partner-world";

/**
 * Issue #107: the one signed webhook of an account. Its routes, who hears
 * what, and how a delivery is retried. The events themselves are in
 * `account-webhook-events-mongo.test.ts`.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [
		ActivityLog,
		GameServer,
		NotificationChannel,
		NotificationOutbox,
		ProvisionJob,
		ServerMember,
	],
});

const SECRET = /^whsec_[\w-]{20,}$/;
const PRIVATE_ADDRESS = "10.0.0.7";
const PRIVATE_HOST_ERROR = "hooks.example.com resolves to a private address";

describe("the signing secret", () => {
	itMongo("is shown once and stored sealed", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		expect(await w.webhook(owner)).toBeNull();

		const secret = await w.secretOf(owner);
		expect(secret).toMatch(SECRET);
		const read = await w.t.request(owner, "GET", WEBHOOK_PATH);
		const text = await read.text();
		expect(text).not.toContain(secret);
		// The address may carry a token, so only its origin comes back.
		expect(text).not.toContain(HOOK_URL);
		expect((await w.webhook(owner))?.targetPreview).toBe(
			"https://hooks.example.com/••••"
		);
		const stored = JSON.stringify(
			await NotificationChannel.find({ accountId: owner.id }).lean().exec()
		);
		expect(stored).not.toContain(secret);
		expect(stored).not.toContain(HOOK_URL);
	});

	itMongo("stays the same when the address changes", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const secret = await w.secretOf(owner);
		const moved = await w.set(owner, "https://hooks.example.com/moved");
		expect(moved.signingSecret).toBeNull();
		expect(await NotificationChannel.countDocuments({})).toBe(1);

		await w.deleteServer(owner);
		await w.drain();
		expect(w.hits.map(({ url }) => url)).toEqual([
			"https://hooks.example.com/moved",
		]);
		expect(await signedWith(w.hits[0], secret)).toBe(true);
	});

	itMongo("a rotated one signs from then on, the old one stops", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const old = await w.secretOf(owner);
		const response = await w.t.request(
			owner,
			"POST",
			`${WEBHOOK_PATH}/rotate-secret`
		);
		expect(response.status).toBe(200);
		const { signingSecret } = (await response.json()) as {
			signingSecret: string;
		};
		expect(signingSecret).toMatch(SECRET);
		expect(signingSecret).not.toBe(old);

		await w.deleteServer(owner);
		await w.drain();
		expect(w.hits).toHaveLength(1);
		expect(await signedWith(w.hits[0], signingSecret)).toBe(true);
		expect(await signedWith(w.hits[0], old)).toBe(false);
	});
});

describe("the account webhook routes", () => {
	itMongo("refuse an address that is not public https", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		for (const url of [
			"http://hooks.example.com/alchemy",
			"https://10.0.0.1/hook",
			"https://127.0.0.1/hook",
			"https://169.254.169.254/latest/meta-data",
			"https://[::1]/hook",
		]) {
			expect((await w.put(owner, url)).status).toBe(400);
		}
		w.receiver.address = PRIVATE_ADDRESS;
		expect((await w.put(owner)).status).toBe(400);
		expect(await NotificationChannel.countDocuments({})).toBe(0);
	});

	itMongo("a host that turns private later gets no request", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		await w.set(owner);
		w.receiver.address = PRIVATE_ADDRESS;

		const tested = await w.t.request(owner, "POST", `${WEBHOOK_PATH}/test`);
		expect(await tested.json()).toEqual({
			error: PRIVATE_HOST_ERROR,
			ok: false,
		});
		await w.deleteServer(owner);
		await w.notifier.deliverDue(tomorrow());
		expect(w.hits).toEqual([]);
		expect(await w.deliveries(owner)).toMatchObject([
			{ attempts: 1, lastError: PRIVATE_HOST_ERROR, status: "pending" },
		]);
	});

	itMongo("a test is signed, marked and not kept as a delivery", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const secret = await w.secretOf(owner);
		const tested = await w.t.request(owner, "POST", `${WEBHOOK_PATH}/test`);
		expect(await tested.json()).toEqual({ error: null, ok: true });
		expect(w.hits).toHaveLength(1);
		expect(w.hits[0]?.body).toMatchObject({
			event: "server.created",
			server: { id: "0".repeat(24) },
			test: true,
		});
		expect(await signedWith(w.hits[0], secret)).toBe(true);
		expect(await w.deliveries(owner)).toEqual([]);
	});

	itMongo("a removed webhook hears nothing more", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const old = await w.secretOf(owner);
		w.receiver.status = 500;
		await w.deleteServer(owner);
		await w.notifier.deliverDue(tomorrow());
		expect(w.hits).toHaveLength(1);

		w.receiver.status = 200;
		const removed = await w.t.request(owner, "DELETE", WEBHOOK_PATH);
		expect(removed.status).toBe(200);
		expect(await w.webhook(owner)).toBeNull();
		await w.drain();
		expect(w.hits).toHaveLength(1);
		const [entry] = await NotificationOutbox.find({}).lean().exec();
		expect(entry?.status).toBe("failed");

		for (const [method, path] of [
			["DELETE", WEBHOOK_PATH],
			["POST", `${WEBHOOK_PATH}/rotate-secret`],
			["POST", `${WEBHOOK_PATH}/test`],
		] as const) {
			expect((await w.t.request(owner, method, path)).status).toBe(404);
		}
		// Set again: a new webhook with its own secret.
		expect(await w.secretOf(owner)).not.toBe(old);
	});

	itMongo("refuse every API key", async () => {
		const w = partnerWorld();
		const { key } = await w.key(await operator(), {
			ownerKey: true,
			permissions: [...PERMISSIONS],
			serverIds: "*",
		});
		for (const [method, path] of [
			["GET", WEBHOOK_PATH],
			["PUT", WEBHOOK_PATH],
			["POST", `${WEBHOOK_PATH}/rotate-secret`],
			["GET", `${WEBHOOK_PATH}/deliveries`],
		] as const) {
			const body = method === "PUT" ? { url: HOOK_URL } : undefined;
			const refused = await w.call(key, method, path, body);
			expect(refused.status).toBe(403);
			expect(refused.body.error?.code).toBe("session_required");
		}
		expect(await NotificationChannel.countDocuments({})).toBe(0);
	});

	itMongo("say so when notifications are off", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const response = await t.request(owner, "PUT", WEBHOOK_PATH, {
			url: HOOK_URL,
		});
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			error: { code: "notifications_disabled" },
		});
	});
});

describe("who hears an event", () => {
	itMongo("only the owner of the server, not its members", async () => {
		const w = webhookWorld();
		const [owner, member] = await Promise.all([
			createUser("owner"),
			createUser("member"),
		]);
		const ownerSecret = await w.secretOf(owner, "https://owner.example.com/");
		const memberSecret = await w.secretOf(
			member,
			"https://member.example.com/"
		);
		const server = await createGameServer(owner.id, {
			status: "pending_payment",
		});
		const id = server._id.toString();
		await ServerMember.create({
			invitedBy: owner.id,
			permissions: [...PERMISSIONS],
			serverId: server._id,
			userId: member.id,
		});
		const deleted = await w.t.request(owner, "DELETE", `/api/servers/${id}`);
		expect(deleted.ok).toBe(true);
		await w.drain();

		expect(w.hits.map(({ url }) => url)).toEqual([
			"https://owner.example.com/",
		]);
		expect(w.hits[0]?.body.server).toEqual({ id });
		expect(await signedWith(w.hits[0], ownerSecret)).toBe(true);
		expect(await signedWith(w.hits[0], memberSecret)).toBe(false);
		expect(await w.deliveries(member)).toEqual([]);
		expect(await w.deliveries(owner)).toMatchObject([
			{ event: "server.deleted", serverId: id, status: "sent" },
		]);
	});

	itMongo("nobody without a webhook, also not once it is set", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const id = await w.deleteServer(owner);
		expect(await waitingEvents(id)).toHaveLength(1);
		await w.drain();
		expect(await waitingEvents(id)).toEqual([]);
		await w.set(owner);
		await w.drain();
		expect(w.hits).toEqual([]);
		expect(await NotificationOutbox.countDocuments({})).toBe(0);
	});
});

describe("retries", () => {
	itMongo("repeat the same delivery until it is acknowledged", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		const secret = await w.secretOf(owner);
		await w.deleteServer(owner);
		w.receiver.status = 500;
		for (const [attempts, delayMs] of [
			[1, 30_000],
			[2, 60_000],
		] as const) {
			const before = Date.now();
			await w.notifier.deliverDue(tomorrow());
			const [entry] = await w.deliveries(owner);
			expect(entry).toMatchObject({
				attempts,
				lastError: "HTTP 500",
				status: "pending",
			});
			const nextAt = Date.parse(entry?.nextAttemptAt ?? "");
			expect(nextAt).toBeGreaterThanOrEqual(before + delayMs);
			expect(nextAt).toBeLessThanOrEqual(Date.now() + delayMs);
			// Not due yet: a pass right now sends nothing.
			const sent = w.hits.length;
			await w.notifier.deliverDue();
			expect(w.hits).toHaveLength(sent);
		}
		expect((await w.webhook(owner))?.lastError).toBe("HTTP 500");

		w.receiver.status = 204;
		await w.drain();
		await w.drain();
		expect(w.hits).toHaveLength(3);
		expect(new Set(w.hits.map(({ deliveryId }) => deliveryId)).size).toBe(1);
		expect(new Set(w.hits.map(({ raw }) => raw)).size).toBe(1);
		for (const hit of w.hits) {
			expect(await signedWith(hit, secret)).toBe(true);
		}
		expect(await w.deliveries(owner)).toMatchObject([
			{ attempts: 3, lastError: null, nextAttemptAt: null, status: "sent" },
		]);
		expect((await w.webhook(owner))?.lastError).toBeNull();
	});

	itMongo("wait as long as a rate limit asks for", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		await w.set(owner);
		await w.deleteServer(owner);
		w.receiver.status = 429;
		w.receiver.retryAfter = "600";
		const before = Date.now();
		await w.notifier.deliverDue(tomorrow());
		const [entry] = await w.deliveries(owner);
		expect(Date.parse(entry?.nextAttemptAt ?? "")).toBeGreaterThanOrEqual(
			before + 600_000
		);
	});

	itMongo("end on their own; the webhook stays on for the next", async () => {
		const w = webhookWorld();
		const owner = await createUser("owner");
		await w.set(owner);
		const first = await w.deleteServer(owner);
		w.receiver.status = 500;
		await w.notifier.deliverDue(tomorrow());
		await NotificationOutbox.updateMany(
			{},
			{ $set: { attempts: ACCOUNT_WEBHOOK_MAX_ATTEMPTS - 1 } }
		).exec();
		await w.notifier.deliverDue(tomorrow());
		expect(await w.deliveries(owner)).toMatchObject([
			{
				attempts: ACCOUNT_WEBHOOK_MAX_ATTEMPTS,
				nextAttemptAt: null,
				serverId: first,
				status: "failed",
			},
		]);

		w.receiver.status = 200;
		w.hits.length = 0;
		const second = await w.deleteServer(owner);
		await w.drain();
		expect(w.hits.map(({ body }) => body.server.id)).toEqual([second]);
	});
});

describe("the delay between attempts", () => {
	test("doubles from half a minute to six hours", () => {
		expect([1, 2, 3, 20].map(accountWebhookBackoffMs)).toEqual([
			30_000, 60_000, 120_000, 21_600_000,
		]);
	});
});
