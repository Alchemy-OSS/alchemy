import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import {
	assertBackupsAllowed,
	assertCopyChecked,
	BACKUPS_BLOCKED_CODE,
	backupRpcRefusal,
	backupsBlockOf,
} from "../src/lib/adopted-backups";
import { createSafetyBackup } from "../src/services/game-ops";
import { createAdoptedServer, idOf, storedServer } from "./helpers/adopted";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #89: an adopted server gets backups only when its agent reports that a
 * list of protected file names applies. Other servers are not affected.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const ADOPTED = { adopted: { unit: "tf2.service" } };
const SINCE = Date.UTC(2026, 11, 20);

const codeOf = (run: () => void): string | null => {
	try {
		run();
		return null;
	} catch (error) {
		return (error as { code?: string }).code ?? "unknown";
	}
};

describe("which servers get backups", () => {
	test("an adopted one only with a reported list", () => {
		expect(backupsBlockOf(ADOPTED, SINCE)).toBeNull();
		expect(backupsBlockOf(ADOPTED, null)).toBe("no_protected_names");
		expect(backupsBlockOf(ADOPTED, undefined)).toBe("agent_outdated");
	});

	test("any other one, whatever its agent reports", () => {
		for (const since of [SINCE, null, undefined]) {
			expect(backupsBlockOf({ adopted: null }, since)).toBeNull();
		}
	});

	test("the tunnel refuses only calls that move backup data", () => {
		expect(backupRpcRefusal("backup.create", "agent_outdated")?.code).toBe(
			BACKUPS_BLOCKED_CODE
		);
		expect(backupRpcRefusal("backup.create", null)).toBeNull();
		for (const method of ["backup.list", "backup.delete"] as const) {
			expect(backupRpcRefusal(method, "agent_outdated")).toBeNull();
		}
	});

	test("a server whose agent never connected is left to the offline answer", () => {
		expect(
			codeOf(() => assertBackupsAllowed({ ...ADOPTED, agent: null }))
		).toBeNull();
		expect(codeOf(() => assertBackupsAllowed({ ...ADOPTED, agent: {} }))).toBe(
			BACKUPS_BLOCKED_CODE
		);
	});

	test("an offsite copy leaves only when it is not older than the list", () => {
		const server = { ...ADOPTED, agent: { hiddenNamesSince: SINCE } };
		const at = (ms: number) => () => assertCopyChecked(server, new Date(ms));
		expect(codeOf(at(SINCE + 1))).toBeNull();
		expect(codeOf(at(SINCE - 1))).toBe(BACKUPS_BLOCKED_CODE);
		expect(
			codeOf(() =>
				assertCopyChecked(
					{ ...ADOPTED, agent: { hiddenNamesSince: null } },
					new Date(SINCE + 1)
				)
			)
		).toBe(BACKUPS_BLOCKED_CODE);
		expect(
			codeOf(() =>
				assertCopyChecked({ adopted: null, agent: {} }, new Date(SINCE - 1))
			)
		).toBeNull();
	});
});

const backup = (params: unknown) => ({
	createdAt: Date.now(),
	id: "backup-1",
	name: (params as { name: string }).name,
	sizeBytes: 1024,
	status: "ready",
});

async function connected(
	kind: "adopted" | "ordinary",
	hiddenNamesSince?: number | null
) {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server =
		kind === "adopted"
			? await createAdoptedServer(owner.id, { staticIp: false })
			: await createGameServer(owner.id);
	const agent = new FakeAgent(t.deps.hub, idOf(server), {
		handlers: {
			"backup.create": backup,
			"backup.restore": () => ({ ok: true }),
		},
		hiddenNamesSince,
	});
	await agent.connect("running");
	const send = (method: string, path: string, body?: unknown) =>
		t.request(owner, method, `/api/servers/${idOf(server)}${path}`, body);
	return { agent, deps: t.deps, send, server };
}

describe("backups of an adopted server", () => {
	for (const [name, since] of [
		["reports no list", null],
		["is too old to report one", undefined],
	] as const) {
		itMongo(`are refused while its agent ${name}`, async () => {
			const { agent, deps, send, server } = await connected("adopted", since);
			for (const [method, path, body] of [
				["POST", "/backups", { name: "now" }],
				["POST", "/backups/backup-1/offsite", undefined],
				["POST", "/backups/backup-1/restore", undefined],
				["GET", "/backups/backup-1/download", undefined],
			] as const) {
				const response = await send(method, path, body);
				expect(response.status).toBe(409);
				expect(await response.text()).toContain(BACKUPS_BLOCKED_CODE);
			}
			// Backups the control plane makes by itself pass the tunnel too.
			const failure = await createSafetyBackup(
				deps,
				idOf(server),
				"before a change",
				null
			).catch((error: unknown) => error);
			expect(failure).toBeInstanceOf(Error);
			expect(
				agent.calls.filter(({ method }) => method.startsWith("backup."))
			).toEqual([]);
		});
	}

	itMongo("work once its agent reports a list", async () => {
		const { agent, send, server } = await connected("adopted", SINCE);
		expect((await send("POST", "/backups", { name: "now" })).status).toBe(201);
		expect(agent.calls.some(({ method }) => method === "backup.create")).toBe(
			true
		);
		expect((await storedServer(server)).agent?.hiddenNamesSince).toBe(SINCE);
	});
});

describe("backups of a server Alchemy created", () => {
	itMongo("work with an older agent", async () => {
		const { send, server } = await connected("ordinary");
		expect((await send("POST", "/backups", { name: "now" })).status).toBe(201);
		expect((await storedServer(server)).agent).not.toHaveProperty(
			"hiddenNamesSince"
		);
	});
});
