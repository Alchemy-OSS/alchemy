import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type {
	CreateNotificationChannelResponse,
	NotificationChannelsResponse,
} from "@alchemy/shared/api";
import {
	NOTIFICATION_MAX_FAILURES,
	SIGNATURE_HEADER,
	verifyWebhookSignature,
} from "@alchemy/shared/notifications";
import mongoose from "mongoose";

import {
	NOTIFICATION_MAX_ATTEMPTS,
	Notifier,
} from "../src/notifications/notifier";
import { logActivity } from "../src/services/activity";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			ServerMember.deleteMany({}),
			ActivityLog.deleteMany({}),
			NotificationChannel.deleteMany({}),
			NotificationOutbox.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const PUBLIC_HOST = () => Promise.resolve(["93.184.216.34"]);

describe("F1 notifications", () => {
	function setup(fetchImpl: typeof fetch) {
		const notifier = new Notifier({
			email: null,
			fetch: fetchImpl,
			resolveHost: PUBLIC_HOST,
			secret: "s".repeat(32),
			webUrl: "https://app.test",
			workerId: "test",
		});
		return { notifier, t: createTestApp({ notifier }) };
	}

	async function addChannel(
		t: ReturnType<typeof createTestApp>,
		user: TestUser,
		serverId: string,
		body: Record<string, unknown>
	) {
		return await t.request(
			user,
			"POST",
			`/api/servers/${serverId}/notifications`,
			body
		);
	}

	itMongo("CRUD keeps targets secret and validates destinations", async () => {
		const { t } = setup(fetch);
		const owner = await createUser("owner");
		const viewer = await createUser("viewer");
		const server = await createGameServer(owner.id);
		await ServerMember.create({
			invitedBy: owner.id,
			permissions: ["console.read"],
			serverId: server._id,
			userId: viewer.id,
		});
		const serverId = server._id.toString();
		const created = await addChannel(t, owner, serverId, {
			events: ["server.crashed", "server.crashed", "disk.low"],
			kind: "webhook",
			name: "Ops",
			target: "https://hooks.example.com/secret-path?token=abc",
		});
		expect(created.status).toBe(201);
		const body = (await created.json()) as CreateNotificationChannelResponse;
		expect(body.signingSecret).toStartWith("whsec_");
		expect(body.channel.events).toEqual(["server.crashed", "disk.low"]);
		expect(body.channel.targetPreview).toBe("https://hooks.example.com/••••");
		const stored = await NotificationChannel.findById(body.channel.id).lean();
		expect(stored?.target).not.toContain("hooks.example.com");
		expect(stored?.secret).not.toContain("whsec_");

		const listed = (await (
			await t.request(owner, "GET", `/api/servers/${serverId}/notifications`)
		).json()) as NotificationChannelsResponse;
		expect(JSON.stringify(listed)).not.toContain("secret-path");
		expect(listed.channels).toHaveLength(1);

		expect(
			(await t.request(viewer, "GET", `/api/servers/${serverId}/notifications`))
				.status
		).toBe(403);
		const privateTarget = await addChannel(t, owner, serverId, {
			events: ["server.crashed"],
			kind: "webhook",
			target: "https://10.0.0.1/hook",
		});
		expect(privateTarget.status).toBe(400);
		// v6: Slack is deliverable, but only to a Slack incoming-webhook URL.
		const slack = await addChannel(t, owner, serverId, {
			events: ["server.crashed"],
			kind: "slack",
			target: "https://hooks.example.com/services/T/B/C",
		});
		expect(slack.status).toBe(400);

		const patched = await t.request(
			owner,
			"PATCH",
			`/api/servers/${serverId}/notifications/${body.channel.id}`,
			{ target: "not a url" }
		);
		expect(patched.status).toBe(400);
		const removed = await t.request(
			owner,
			"DELETE",
			`/api/servers/${serverId}/notifications/${body.channel.id}`
		);
		expect(removed.status).toBe(200);
		expect(await NotificationChannel.countDocuments()).toBe(0);
	});

	itMongo("activity is delivered, signed, to subscribed channels", async () => {
		const deliveries: { body: string; headers: Headers; url: string }[] = [];
		const { notifier, t } = setup(((url: string, init: RequestInit) => {
			deliveries.push({
				body: String(init.body),
				headers: new Headers(init.headers),
				url,
			});
			return Promise.resolve(new Response(null, { status: 204 }));
		}) as unknown as typeof fetch);
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, { name: "Crashy" });
		const serverId = server._id.toString();
		const webhook = (await (
			await addChannel(t, owner, serverId, {
				events: ["server.crashed", "server.crash_loop"],
				kind: "webhook",
				target: "https://hooks.example.com/a",
			})
		).json()) as CreateNotificationChannelResponse;
		await addChannel(t, owner, serverId, {
			events: ["disk.low"],
			kind: "discord",
			target: "https://discord.com/api/webhooks/123/abc_DEF",
		});
		notifier.start();
		try {
			for (let i = 0; i < 4; i += 1) {
				await logActivity({
					message: "Game crashed: exit 1",
					serverId,
					type: "power.crashed",
				});
			}
			// 4 crashes + 1 crash loop queued for the webhook channel.
			await waitFor(
				async () => (await NotificationOutbox.countDocuments()) >= 5,
				{ message: "outbox entries" }
			);
			await notifier.settle();
			await notifier.deliverDue();
		} finally {
			await notifier.stop();
		}
		// 4 crashes + 1 crash loop, all to the webhook; nothing to Discord.
		expect(deliveries).toHaveLength(5);
		expect(
			deliveries.every((d) => d.url === "https://hooks.example.com/a")
		).toBe(true);
		const events = deliveries.map((d) => JSON.parse(d.body).event);
		expect(events.filter((e) => e === "server.crash_loop")).toHaveLength(1);
		const [first] = deliveries;
		expect(JSON.parse(first?.body ?? "{}").server).toEqual({
			id: serverId,
			name: "Crashy",
		});
		expect(
			await verifyWebhookSignature({
				body: first?.body ?? "",
				header: first?.headers.get(SIGNATURE_HEADER) ?? "",
				secret: webhook.signingSecret ?? "",
			})
		).toBe(true);
		expect(await NotificationOutbox.countDocuments({ status: "sent" })).toBe(5);
		const channel = await NotificationChannel.findById(
			webhook.channel.id
		).lean();
		expect(channel?.lastDeliveredAt).toBeInstanceOf(Date);
	});

	itMongo("a failing channel is disabled after repeated failures", async () => {
		const { notifier, t } = setup((() =>
			Promise.resolve(
				new Response("gone", { status: 410 })
			)) as unknown as typeof fetch);
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const serverId = server._id.toString();
		const created = (await (
			await addChannel(t, owner, serverId, {
				events: ["backup.failed"],
				kind: "webhook",
				target: "https://hooks.example.com/dead",
			})
		).json()) as CreateNotificationChannelResponse;
		for (let i = 0; i < NOTIFICATION_MAX_FAILURES + 2; i += 1) {
			await notifier.emit(serverId, {
				data: {},
				event: "backup.failed",
				message: "Backup failed",
			});
		}
		await notifier.settle();
		// One failed attempt per channel per pass (a failing destination never
		// takes a whole pass).
		for (let i = 0; i < NOTIFICATION_MAX_FAILURES; i += 1) {
			await notifier.deliverDue();
		}
		const channel = await NotificationChannel.findById(
			created.channel.id
		).lean();
		expect(channel?.enabled).toBe(false);
		expect(channel?.disabledReason).toBe("too_many_failures");
		// The response body is not echoed.
		expect(channel?.lastError).toBe("HTTP 410");
		expect(await NotificationOutbox.countDocuments({ status: "pending" })).toBe(
			0
		);
		// Nothing more is queued for a disabled channel.
		expect(
			await notifier.emit(serverId, {
				data: {},
				event: "backup.failed",
				message: "Backup failed",
			})
		).toBe(0);
		// Re-enabling resets the failure count.
		const reenabled = await t.request(
			owner,
			"PATCH",
			`/api/servers/${serverId}/notifications/${created.channel.id}`,
			{ enabled: true }
		);
		expect(reenabled.status).toBe(200);
		const after = await NotificationChannel.findById(created.channel.id).lean();
		expect(after?.failCount).toBe(0);
		expect(after?.disabledReason).toBeNull();
	});

	itMongo(
		"rate limits back off, count as attempts, but not failures",
		async () => {
			const { notifier, t } = setup((() =>
				Promise.resolve(
					new Response(null, { headers: { "retry-after": "0" }, status: 429 })
				)) as unknown as typeof fetch);
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id);
			const serverId = server._id.toString();
			const created = (await (
				await addChannel(t, owner, serverId, {
					events: ["backup.failed"],
					kind: "webhook",
					target: "https://hooks.example.com/slow",
				})
			).json()) as CreateNotificationChannelResponse;
			const before = Date.now();
			await notifier.emit(serverId, {
				data: {},
				event: "backup.failed",
				message: "Backup failed",
			});
			await notifier.settle();
			await notifier.deliverDue();
			let entry = await NotificationOutbox.findOne().lean();
			expect(entry?.status).toBe("pending");
			// `Retry-After: 0` never retries sooner than the 30 s floor.
			expect(entry?.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
				before + 30_000
			);
			for (let i = 1; i < NOTIFICATION_MAX_ATTEMPTS; i += 1) {
				await NotificationOutbox.updateOne(
					{},
					{ $set: { nextAttemptAt: new Date(Date.now() - 1000) } }
				);
				await notifier.deliverDue();
			}
			entry = await NotificationOutbox.findOne().lean();
			expect(entry?.attempts).toBe(NOTIFICATION_MAX_ATTEMPTS);
			expect(entry?.status).toBe("failed");
			const channel = await NotificationChannel.findById(
				created.channel.id
			).lean();
			expect(channel?.failCount).toBe(0);
			expect(channel?.enabled).toBe(true);
		}
	);

	itMongo(
		"a removed or demoted member's channels stop; others are untouched",
		async () => {
			const { notifier, t } = setup((() =>
				Promise.resolve(
					new Response(null, { status: 204 })
				)) as unknown as typeof fetch);
			const owner = await createUser("owner");
			const keeper = await createUser("keeper");
			const leaver = await createUser("leaver");
			const demoted = await createUser("demoted");
			const server = await createGameServer(owner.id);
			const serverId = server._id.toString();
			const memberships = new Map<string, string>();
			for (const user of [keeper, leaver, demoted]) {
				const row = await ServerMember.create({
					invitedBy: owner.id,
					permissions: ["settings", "console.read"],
					serverId: server._id,
					userId: user.id,
				});
				memberships.set(user.id, row._id.toString());
			}
			const channelOf = async (user: TestUser) =>
				(
					(await (
						await addChannel(t, user, serverId, {
							events: ["server.crashed"],
							kind: "webhook",
							target: `https://hooks.example.com/${user.name}`,
						})
					).json()) as CreateNotificationChannelResponse
				).channel.id;
			const ownerChannel = await channelOf(owner);
			const keeperChannel = await channelOf(keeper);
			const leaverChannel = await channelOf(leaver);
			const demotedChannel = await channelOf(demoted);
			await NotificationOutbox.create({
				channelId: toObjectId(leaverChannel),
				payload: { id: "queued" } as never,
				serverId: server._id,
			});
			const base = `/api/servers/${serverId}/members`;
			// Keeping `settings` keeps the channel.
			expect(
				(
					await t.request(
						owner,
						"PATCH",
						`${base}/${memberships.get(keeper.id)}`,
						{ permissions: ["settings"] }
					)
				).status
			).toBe(200);
			expect(
				(
					await t.request(
						owner,
						"PATCH",
						`${base}/${memberships.get(demoted.id)}`,
						{ permissions: ["console.read"] }
					)
				).status
			).toBe(200);
			expect(
				(
					await t.request(
						owner,
						"DELETE",
						`${base}/${memberships.get(leaver.id)}`
					)
				).status
			).toBe(200);
			const state = async (id: string) =>
				await NotificationChannel.findById(id).lean();
			expect((await state(ownerChannel))?.enabled).toBe(true);
			expect((await state(keeperChannel))?.enabled).toBe(true);
			for (const id of [leaverChannel, demotedChannel]) {
				const channel = await state(id);
				expect(channel?.enabled).toBe(false);
				expect(channel?.disabledReason).toBe("creator_lost_permission");
			}
			expect(
				await NotificationOutbox.countDocuments({
					channelId: toObjectId(leaverChannel),
					status: "pending",
				})
			).toBe(0);
			expect(
				await ActivityLog.countDocuments({
					type: "notifications.disabled_on_revoke",
				})
			).toBe(2);
			// Events now reach only the owner's and the keeper's channels.
			expect(
				await notifier.emit(serverId, {
					data: {},
					event: "server.crashed",
					message: "crash",
				})
			).toBe(2);
			// The DTO reports the new reason only when the contract knows it.
			const list = (await (
				await t.request(owner, "GET", `/api/servers/${serverId}/notifications`)
			).json()) as NotificationChannelsResponse;
			const listed = list.channels.find((c) => c.id === leaverChannel);
			expect(listed?.enabled).toBe(false);
			// The owner turning it back on adopts it.
			expect(
				(
					await t.request(
						owner,
						"PATCH",
						`/api/servers/${serverId}/notifications/${leaverChannel}`,
						{ enabled: true }
					)
				).status
			).toBe(200);
			const adopted = await state(leaverChannel);
			expect(adopted?.enabled).toBe(true);
			expect(adopted?.disabledReason).toBeNull();
			expect(adopted?.createdBy).toBe(owner.id);
		}
	);

	itMongo("the test route delivers right away and reports errors", async () => {
		let status = 204;
		const { t } = setup((() =>
			Promise.resolve(
				new Response(null, { status })
			)) as unknown as typeof fetch);
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const serverId = server._id.toString();
		const created = (await (
			await addChannel(t, owner, serverId, {
				events: ["server.woke"],
				kind: "discord",
				target: "https://discord.com/api/webhooks/1/x",
			})
		).json()) as CreateNotificationChannelResponse;
		const path = `/api/servers/${serverId}/notifications/${created.channel.id}/test`;
		expect(await (await t.request(owner, "POST", path)).json()).toEqual({
			error: null,
			ok: true,
		});
		status = 401;
		expect(await (await t.request(owner, "POST", path)).json()).toEqual({
			error: "HTTP 401",
			ok: false,
		});
	});
});
