import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	NOT_RESPONDING_SIGNATURE,
	type UnresponsiveAction,
	type UnresponsiveEvent,
	unresponsiveMessage,
} from "@alchemy/shared/unresponsive";
import { Types } from "mongoose";

import { buildRuntimeConfig } from "../src/lib/runtime-config";
import {
	countsTowardCrashLoop,
	notificationForActivity,
} from "../src/notifications/activity-map";
import type { ActivityInput } from "../src/services/activity";
import type {
	CrashInput,
	RecordedCrash,
} from "../src/services/crash-incidents";
import {
	acceptsUnresponsiveReport,
	handleUnresponsiveEvent,
	RESPONDING_ACTIVITY,
	respondingMessage,
	UNRESPONSIVE_ACTIVITY,
	unresponsiveSettingsDto,
} from "../src/services/unresponsive";

const SERVER_ID = "64f0000000000000000000aa";
const INCIDENT_ID = new Types.ObjectId("64f0000000000000000000bb");

const runtimeServer = (action?: UnresponsiveAction) => ({
	desiredState: "running" as const,
	gameId: "minecraft-java" as const,
	localPort: null,
	planId: "ember" as const,
	variables: new Map([["RCON_PASSWORD", "a-strong-password-1234"]]),
	...(action ? { unresponsive: { action } } : {}),
});

describe("hung server detection: runtime config", () => {
	test("servers without a setting get notify-only detection", () => {
		expect(buildRuntimeConfig(runtimeServer()).unresponsive).toEqual({
			action: "notify",
			failedChecks: 5,
			windowMs: 120_000,
		});
	});

	test("restart is passed on and off sends no detection at all", () => {
		expect(
			buildRuntimeConfig(runtimeServer("restart")).unresponsive?.action
		).toBe("restart");
		expect("unresponsive" in buildRuntimeConfig(runtimeServer("off"))).toBe(
			false
		);
	});

	test("an unknown stored value falls back to notify", () => {
		const server = {
			...runtimeServer(),
			unresponsive: { action: "reboot" as UnresponsiveAction },
		};
		expect(buildRuntimeConfig(server).unresponsive?.action).toBe("notify");
	});
});

describe("hung server detection: settings answer", () => {
	test("reports the stored action and whether the agent can detect", () => {
		const dto = unresponsiveSettingsDto({
			agent: { features: ["crash-report", "hung-detect"] } as never,
			unresponsive: { action: "restart" },
		});
		expect(dto).toEqual({
			action: "restart",
			agentSupported: true,
			failedChecks: 5,
			startupGraceSeconds: 300,
			windowSeconds: 120,
		});
	});

	test("older agents and servers never connected are not supported", () => {
		expect(
			unresponsiveSettingsDto({
				agent: { features: ["crash-report"] } as never,
				unresponsive: null,
			})
		).toMatchObject({ action: "notify", agentSupported: false });
		expect(
			unresponsiveSettingsDto({ agent: null, unresponsive: undefined })
				.agentSupported
		).toBe(false);
	});
});

describe("hung server detection: notifications", () => {
	test("a not responding report is sent as server.crashed with its incident", () => {
		const message = unresponsiveMessage({
			outcome: "restarting",
			unansweredMs: 180_000,
		});
		const notification = notificationForActivity({
			createdAt: new Date(),
			message,
			metadata: {
				incidentId: "inc-1",
				outcome: "restarting",
				signatures: [NOT_RESPONDING_SIGNATURE.id],
			},
			serverId: SERVER_ID,
			type: UNRESPONSIVE_ACTIVITY,
		});
		expect(notification).toEqual({
			data: {
				incidentId: "inc-1",
				outcome: "restarting",
				signatures: ["not-responding"],
			},
			event: "server.crashed",
			message,
		});
		expect(message).toBe(
			"The server is running but stopped answering for 3 minutes. It is being restarted."
		);
	});

	test("answering again is activity only", () => {
		expect(
			notificationForActivity({
				createdAt: new Date(),
				message: respondingMessage(90_000),
				serverId: SERVER_ID,
				type: RESPONDING_ACTIVITY,
			})
		).toBeNull();
		expect(respondingMessage(90_000)).toBe(
			"The server answers again after 90 seconds without an answer"
		);
		expect(respondingMessage(600_000)).toContain("after 10 minutes");
	});
});

interface FakeServer {
	_id: Types.ObjectId;
	desiredState: string;
	status: string;
	unresponsive?: { action: UnresponsiveAction } | null;
}

function harness(
	server: FakeServer | null,
	recordCrash?: (input: CrashInput) => Promise<RecordedCrash>
) {
	const activities: ActivityInput[] = [];
	const recorded: CrashInput[] = [];
	const published: unknown[] = [];
	const deps = {
		bus: { consoleTail: () => ["[12:00] Can't keep up!", "[12:01] tick"] },
		logActivity: (input: ActivityInput) => {
			activities.push(input);
			return Promise.resolve();
		},
		recordCrash:
			recordCrash ??
			((input: CrashInput) => {
				recorded.push(input);
				return Promise.resolve({
					folded: false,
					incident: {
						_id: INCIDENT_ID,
						occurrences: 1,
						signatureIds: [...(input.signatureIds ?? [])],
					},
				} as unknown as RecordedCrash);
			}),
		secret: "platform-secret",
		store: {
			findById: () => Promise.resolve(server as unknown as GameServerDoc),
			publish: (doc: GameServerDoc) => {
				published.push(doc);
			},
		},
	};
	return { activities, deps, published, recorded };
}

const activeServer = (fields: Partial<FakeServer> = {}): FakeServer => ({
	_id: new Types.ObjectId(SERVER_ID),
	desiredState: "running",
	status: "active",
	...fields,
});

const detected: UnresponsiveEvent = {
	event: "unresponsive",
	failedChecks: 6,
	outcome: "notified",
	phase: "detected",
	unansweredMs: 150_000,
};

describe("hung server detection: agent reports", () => {
	test("detected stores a Not responding incident and notifies like a crash", async () => {
		const t = harness(activeServer());
		await handleUnresponsiveEvent(t.deps, SERVER_ID, detected);
		expect(t.recorded).toHaveLength(1);
		expect(t.recorded[0]?.signatureIds).toEqual(["not-responding"]);
		expect(t.recorded[0]?.consoleLines).toEqual([
			"[12:00] Can't keep up!",
			"[12:01] tick",
		]);
		expect(t.activities).toEqual([
			{
				message: unresponsiveMessage(detected),
				metadata: {
					failedChecks: 6,
					incidentId: INCIDENT_ID.toString(),
					occurrences: 1,
					outcome: "notified",
					signatures: ["not-responding"],
					unansweredMs: 150_000,
				},
				serverId: SERVER_ID,
				type: UNRESPONSIVE_ACTIVITY,
			},
		]);
		expect(t.published).toHaveLength(1);
	});

	test("the restart limit outcome is kept in the activity", async () => {
		const t = harness(activeServer({ unresponsive: { action: "restart" } }));
		await handleUnresponsiveEvent(t.deps, SERVER_ID, {
			...detected,
			outcome: "restart_limit",
		});
		expect(t.activities[0]?.metadata?.outcome).toBe("restart_limit");
		expect(t.activities[0]?.message).toContain("It was not restarted");
	});

	test("recovered logs that the server answers again without an incident", async () => {
		const t = harness(activeServer());
		await handleUnresponsiveEvent(t.deps, SERVER_ID, {
			event: "unresponsive",
			failedChecks: 7,
			phase: "recovered",
			unansweredMs: 200_000,
		});
		expect(t.recorded).toHaveLength(0);
		expect(t.activities).toEqual([
			{
				message: respondingMessage(200_000),
				metadata: { failedChecks: 7, unansweredMs: 200_000 },
				serverId: SERVER_ID,
				type: RESPONDING_ACTIVITY,
			},
		]);
	});

	test("reports are ignored when the setting is off, the server is not up or unknown", async () => {
		const ignored = [
			activeServer({ unresponsive: { action: "off" } }),
			activeServer({ desiredState: "hibernated" }),
			activeServer({ status: "installing" }),
			activeServer({ status: "hibernating" }),
			null,
		];
		for (const server of ignored) {
			const t = harness(server);
			await handleUnresponsiveEvent(t.deps, SERVER_ID, detected);
			expect(t.recorded).toHaveLength(0);
			expect(t.activities).toHaveLength(0);
		}
		expect(
			acceptsUnresponsiveReport(activeServer() as unknown as GameServerDoc)
		).toBe(true);
	});

	test("a failed incident write still notifies, without an incident id", async () => {
		const t = harness(activeServer(), () =>
			Promise.reject(new Error("mongo down"))
		);
		await handleUnresponsiveEvent(t.deps, SERVER_ID, detected);
		expect(t.activities).toHaveLength(1);
		expect(t.activities[0]?.metadata).toEqual({
			failedChecks: 6,
			outcome: "notified",
			unansweredMs: 150_000,
		});
		expect(t.published).toHaveLength(0);
	});
});

describe("crash-loop notification", () => {
	test("a game that stopped answering is not counted as a crash", () => {
		const crashed = { event: "server.crashed" } as const;
		expect(
			countsTowardCrashLoop({ type: UNRESPONSIVE_ACTIVITY }, crashed)
		).toBe(false);
		expect(countsTowardCrashLoop({ type: "power.crashed" }, crashed)).toBe(
			true
		);
	});
});

describe("stored setting", () => {
	test("the database accepts only a known action", () => {
		const server = (unresponsive: unknown) =>
			new GameServer({ unresponsive }).validateSync()?.errors ?? {};
		expect(Object.keys(server({ action: "reboot" }))).toContain(
			"unresponsive.action"
		);
		expect(Object.keys(server({ action: "restart" }))).not.toContain(
			"unresponsive.action"
		);
		expect(Object.keys(server(null))).not.toContain("unresponsive");
	});
});
