import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { CatalogFeatures } from "@alchemy/shared/api";
import {
	WAKER_ASSIGNMENTS_PATH,
	type WakerAssignmentsResponse,
} from "@alchemy/shared/waker";

import { createTestApp } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	expectRefused,
	type PathContext,
	pathConfig,
	START_PATHS,
	seedPath,
	snapshot,
	wakerHeaders,
} from "./helpers/starts-paused-world";

/**
 * B3 of the pause switch for starts (`SERVER_STARTS_PAUSED`): every HTTP
 * path that starts a game is refused with 503 `starts_paused` and changes
 * nothing; with the switch off the same paths behave as before; stop,
 * hibernate, delete, files and backups keep working while it is on; and
 * `/health`, the catalog and the waker assignments report it.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, FleetRollout, GameServer, ProvisionJob],
});

const sent = (ctx: PathContext): string[] =>
	ctx.agent?.calls.map((call) => call.method) ?? [];

describe("starts paused: every start path answers 503 starts_paused", () => {
	for (const path of START_PATHS) {
		itMongo(`${path.name}: refused, nothing changed`, async () => {
			const ctx = await seedPath(path, true);
			const before = await snapshot();
			await expectRefused(await path.request(ctx));
			// Nothing reached the agent, no job, no server, no rollout changed.
			expect(sent(ctx)).toEqual([]);
			expect(await snapshot()).toEqual(before);
		});
	}
});

describe("switch off: the same paths behave as before", () => {
	for (const path of START_PATHS) {
		itMongo(`${path.name}: ${path.off.status}`, async () => {
			const ctx = await seedPath(path, false);
			const response = await path.request(ctx);
			expect(response.status).toBe(path.off.status);
			for (const method of path.off.rpc ?? []) {
				expect(sent(ctx)).toContain(method);
			}
			if (path.off.job) {
				expect(
					await ProvisionJob.exists({ action: path.off.job, status: "queued" })
				).not.toBeNull();
			}
		});
	}
});

describe("starts paused: what stops a game or reads data keeps working", () => {
	const running = {
		agent: "running",
		server: { powerState: "running" },
	} as const;
	const stopped = {
		agent: "stopped",
		server: { powerState: "stopped" },
	} as const;

	for (const action of ["stop", "kill"] as const) {
		itMongo(`power ${action} reaches the agent`, async () => {
			const ctx = await seedPath(running, true);
			const response = await ctx.t.request(
				ctx.owner,
				"POST",
				`/api/servers/${ctx.serverId}/power`,
				{ action }
			);
			expect(response.status).toBe(200);
			expect(sent(ctx)).toEqual([`power.${action}`]);
		});
	}

	itMongo("hibernate is queued and the queue runs it", async () => {
		const ctx = await seedPath({ agent: null }, true);
		const response = await ctx.t.request(
			ctx.owner,
			"POST",
			`/api/servers/${ctx.serverId}/hibernate`
		);
		expect(response.status).toBe(200);
		const claimed = await ctx.t.deps.queue.claimNext("worker-1");
		expect(claimed).toMatchObject({ action: "hibernate", status: "running" });
	});

	itMongo("delete is queued and the queue runs it", async () => {
		const ctx = await seedPath({ agent: null }, true);
		const response = await ctx.t.request(
			ctx.owner,
			"DELETE",
			`/api/servers/${ctx.serverId}`
		);
		expect(response.status).toBe(200);
		const claimed = await ctx.t.deps.queue.claimNext("worker-1");
		expect(claimed).toMatchObject({ action: "destroy", status: "running" });
	});

	itMongo("files are listed", async () => {
		const ctx = await seedPath(running, true, {
			"fs.list": () => ({ entries: [], path: "" }),
		});
		const response = await ctx.t.request(
			ctx.owner,
			"GET",
			`/api/servers/${ctx.serverId}/files?path=`
		);
		expect(response.status).toBe(200);
		expect(sent(ctx)).toEqual(["fs.list"]);
	});

	itMongo("backups are listed and an offsite copy downloads", async () => {
		const t = createTestApp({
			config: {
				...pathConfig(true),
				backupS3: {
					accessKeyId: "AKIDTEST",
					bucket: "test-bucket",
					endpoint: "http://127.0.0.1:9",
					forcePathStyle: true,
					prefix: "game-backups/",
					region: "us-east-1",
					secretAccessKey: "secret-test",
				},
			},
		});
		const ctx = await seedPath({ agent: null }, true);
		await BackupRecord.create({
			backupId: "bk_1",
			location: "remote",
			name: "Nightly",
			s3Key: `game-backups/${ctx.serverId}/bk_1.tar.gz`,
			serverId: ctx.server._id,
			uploadedAt: new Date(),
		});
		const base = `/api/servers/${ctx.serverId}/backups`;
		expect((await t.request(ctx.owner, "GET", base)).status).toBe(200);
		const download = await t.request(ctx.owner, "GET", `${base}/bk_1/download`);
		expect(download.status).toBe(302);
		expect(download.headers.get("location")).toContain("bk_1.tar.gz");
	});

	itMongo("a restore of a stopped game goes through", async () => {
		const ctx = await seedPath(stopped, true);
		const response = await ctx.t.request(
			ctx.owner,
			"POST",
			`/api/servers/${ctx.serverId}/backups/bk_1/restore`
		);
		expect(response.status).toBe(200);
		// The tunnel asked the agent for the game's state before it sent it.
		expect(sent(ctx)).toEqual(["status.get", "backup.restore"]);
	});

	itMongo(
		"a variable change of a stopped game applies without a start",
		async () => {
			const ctx = await seedPath(stopped, true);
			const response = await ctx.t.request(
				ctx.owner,
				"PATCH",
				`/api/servers/${ctx.serverId}`,
				{ variables: { MAX_PLAYERS: "31" } }
			);
			expect(response.status).toBe(200);
			const applied = ctx.agent?.calls.find(
				(call) => call.method === "config.apply"
			);
			expect(applied?.params).toMatchObject({ restart: false });
			const stored = await GameServer.findById(ctx.serverId).lean();
			expect(stored?.variables).toMatchObject({ MAX_PLAYERS: "31" });
		}
	);

	itMongo("a rename of a running server applies", async () => {
		const ctx = await seedPath(running, true);
		const response = await ctx.t.request(
			ctx.owner,
			"PATCH",
			`/api/servers/${ctx.serverId}`,
			{ name: "Renamed" }
		);
		expect(response.status).toBe(200);
		expect((await GameServer.findById(ctx.serverId).lean())?.name).toBe(
			"Renamed"
		);
	});

	itMongo("the plan of an asleep server changes (nothing starts)", async () => {
		const ctx = await seedPath(
			{
				agent: null,
				server: { desiredState: "hibernated", status: "hibernated" },
			},
			true
		);
		const response = await ctx.t.request(
			ctx.owner,
			"POST",
			`/api/servers/${ctx.serverId}/plan`,
			{ planId: "blaze" }
		);
		expect(response.status).toBe(200);
		expect((await GameServer.findById(ctx.serverId).lean())?.planId).toBe(
			"blaze"
		);
		expect(
			await ProvisionJob.exists({ action: { $in: ["wake", "deploy"] } })
		).toBeNull();
	});
});

describe("the switch is reported", () => {
	for (const startsPaused of [true, false]) {
		itMongo(
			`/health, the catalog and the waker assignments say ${startsPaused}`,
			async () => {
				const ctx = await seedPath(
					{
						agent: null,
						server: {
							desiredState: "hibernated",
							ipv4: "5.6.7.8",
							status: "hibernated",
							wakerServerId: "4242",
						},
					},
					startsPaused
				);
				const health = await ctx.t.request(null, "GET", "/health");
				expect(health.status).toBe(200);
				expect(await health.json()).toMatchObject({ ok: true, startsPaused });
				const catalog = (await (
					await ctx.t.request(null, "GET", "/api/catalog")
				).json()) as { features?: CatalogFeatures };
				expect(catalog.features?.startsPaused).toBe(startsPaused);
				const assignments = (await (
					await ctx.t.request(
						null,
						"GET",
						WAKER_ASSIGNMENTS_PATH,
						undefined,
						wakerHeaders()
					)
				).json()) as WakerAssignmentsResponse;
				expect(assignments.startsPaused).toBe(startsPaused);
				// Paused: sent as disabled (no reason), so no waker asks for a wake.
				expect(assignments.assignments).toHaveLength(1);
				expect(assignments.assignments[0]?.state).toBe(
					startsPaused ? "disabled" : "hibernated"
				);
				expect(assignments.assignments[0]?.disabledReason).toBeUndefined();
			}
		);
	}
});
