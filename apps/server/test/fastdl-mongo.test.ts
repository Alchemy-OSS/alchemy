import { afterEach, beforeEach, describe, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { FastDl } from "@alchemy/db/models/fast-dl.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
} from "@alchemy/shared/api";
import type { FastDlDto } from "@alchemy/shared/fastdl";

import { FastDlService } from "../src/services/fastdl/service";
import { createLocalPublicFileDriver } from "../src/services/public-files/local";
import { removeCollaboration } from "../src/services/server-delete";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, FastDl, GameServer],
});

/** A client that parses every game (TF2 is hidden from older clients). */
const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};
const CONFIG = "tf/cfg/server.cfg";
const KEY = /[0-9a-f]{32}/;
const MAP = "tf/maps/cp_arena.bsp";
const OWN_CONFIG = 'hostname "Mine"\nrcon_password "hunter2"\n';

let root = "";
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "fastdl-"));
});
afterEach(async () => {
	await rm(root, { force: true, recursive: true });
});

interface GameFile {
	content: string;
	modifiedAt: number;
	type?: "file" | "symlink";
}

/** The file RPCs of an agent over a plain map of files. */
function gameFiles(initial: Record<string, string>) {
	const files = new Map<string, GameFile>(
		Object.entries(initial).map(([path, content]) => [
			path,
			{ content, modifiedAt: 1000 },
		])
	);
	const need = (params: unknown): [string, GameFile] => {
		const { path } = params as { path: string };
		const file = files.get(path);
		if (!file) {
			throw new AgentRpcFailure("not_found");
		}
		return [path, file];
	};
	const entry = (
		path: string,
		type: "directory" | "file" | "symlink",
		file?: GameFile
	) => ({
		editable: false,
		mode: "644",
		modifiedAt: file?.modifiedAt ?? 0,
		name: path.slice(path.lastIndexOf("/") + 1),
		path,
		size: file ? Buffer.byteLength(file.content) : 0,
		type,
	});
	const handlers = {
		"console.command": () => ({ ok: true }),
		"fs.list": (params: unknown) => {
			const { path: folder } = params as { path: string };
			const entries = new Map<string, ReturnType<typeof entry>>();
			for (const [path, file] of files) {
				if (path.startsWith(`${folder}/`)) {
					const [name = "", ...rest] = path.slice(folder.length + 1).split("/");
					entries.set(
						name,
						rest.length > 0
							? entry(`${folder}/${name}`, "directory")
							: entry(path, file.type ?? "file", file)
					);
				}
			}
			if (entries.size === 0) {
				throw new AgentRpcFailure("not_found");
			}
			return { entries: [...entries.values()] };
		},
		"fs.readChunk": (params: unknown) => {
			const { length, offset } = params as { length: number; offset: number };
			const all = Buffer.from(need(params)[1].content);
			const part = all.subarray(offset, offset + length);
			return {
				bytesRead: part.byteLength,
				data: part.toString("base64"),
				eof: offset + part.byteLength >= all.byteLength,
				size: all.byteLength,
			};
		},
		"fs.readText": (params: unknown) => {
			const { content } = need(params)[1];
			return { content, size: content.length };
		},
		"fs.stat": (params: unknown) => {
			const [path, file] = need(params);
			return entry(path, file.type ?? "file", file);
		},
		"fs.writeText": (params: unknown) => {
			const { content, path } = params as { content: string; path: string };
			files.set(path, { content, modifiedAt: Date.now() });
			return { ok: true };
		},
	};
	return { files, handlers };
}

async function world(
	initial: Record<string, string> = {
		[CONFIG]: OWN_CONFIG,
		[MAP]: "VBSP arena",
		"tf/addons/sourcemod/configs/databases.cfg": "secret",
		"tf/maps/ctf_2fort.bsp": "VBSP stock",
		"tf/materials/arena/wall.vmt": '"UnlitGeneric" { }',
	},
	fields: Record<string, unknown> = {}
) {
	const t = createTestApp({ released: () => true });
	const driver = createLocalPublicFileDriver(join(root, "public"));
	const fastDl = new FastDlService({
		compress: async (source, target) => {
			await Bun.write(target, `BZh ${await Bun.file(source).text()}`);
			return true;
		},
		driver,
		hub: t.deps.hub,
		publicApiUrl: t.deps.config.publicApiUrl,
		tempRoot: join(root, "tmp"),
	});
	t.deps.fastDl = fastDl;
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, { gameId: "tf2", ...fields });
	const serverId = server._id.toString();
	const { files, handlers } = gameFiles(initial);
	const agent = new FakeAgent(t.deps.hub, serverId, { handlers });
	const call = async (method: string, path = "", body?: unknown) => {
		const response = await t.request(
			owner,
			method,
			`/api/servers/${serverId}/fastdl${path}`,
			body,
			CURRENT_CLIENT
		);
		return {
			body: (await response.json()) as FastDlDto & {
				error?: { code: string };
			},
			status: response.status,
		};
	};
	return {
		agent,
		call,
		/** What a player's game gets, without any sign-in. */
		download: (url: string, headers: Record<string, string> = {}) =>
			t.app.request(new URL(url).pathname, { headers }),
		fastDl,
		files,
		server,
		serverId,
		store: driver.forTenant(`fastdl/${serverId}`),
		t,
	};
}

const urlOf = (dto: FastDlDto): string => dto.url ?? "";
const stored = async (w: Awaited<ReturnType<typeof world>>) =>
	(await w.store.list()).map((file) => file.path);

describe("FastDL of a TF2 server", () => {
	itMongo("publishes the custom map and points the game at it", async () => {
		const w = await world();
		await w.agent.connect("running");
		const on = await w.call("PUT", "", { enabled: true });
		expect(on.status).toBe(200);
		expect(on.body).toMatchObject({ enabled: true, state: "syncing" });
		await w.fastDl.idle();

		const { body } = await w.call("GET");
		expect(body).toMatchObject({
			fileCount: 2,
			lastError: null,
			skippedCount: 0,
			state: "ready",
			unavailable: null,
		});
		expect(await stored(w)).toEqual([
			"maps/cp_arena.bsp.bz2",
			"materials/arena/wall.vmt.bz2",
		]);

		const map = await w.download(`${urlOf(body)}maps/cp_arena.bsp.bz2`);
		expect(map.status).toBe(200);
		expect(await map.text()).toBe("BZh VBSP arena");
		expect(map.headers.get("content-type")).toBe("application/octet-stream");
		expect(map.headers.get("x-content-type-options")).toBe("nosniff");

		const config = w.files.get(CONFIG)?.content ?? "";
		expect(config.startsWith(OWN_CONFIG)).toBe(true);
		expect(config).toContain(`sv_downloadurl "${body.url}"`);
		expect(
			w.agent.calls.filter((entry) => entry.method === "console.command")
		).toEqual([
			{
				method: "console.command",
				params: { command: `sv_downloadurl "${body.url}"` },
			},
		]);
	});

	itMongo("serves nothing else, and ranges of what it serves", async () => {
		const w = await world();
		await w.agent.connect("running");
		const { body } = await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		const url = urlOf(body);
		for (const path of [
			"cfg/server.cfg",
			"maps/cp_arena.bsp",
			"maps/ctf_2fort.bsp.bz2",
			"maps/%2e%2e/%2e%2e/secret",
			"maps/%00.bz2",
			"",
		]) {
			expect(`${path} ${(await w.download(`${url}${path}`)).status}`).toBe(
				`${path} 404`
			);
		}
		const other = url.replace(KEY, "0".repeat(32));
		expect((await w.download(`${other}maps/cp_arena.bsp.bz2`)).status).toBe(
			404
		);

		const file = `${url}maps/cp_arena.bsp.bz2`;
		const part = await w.download(file, { range: "bytes=4-7" });
		expect(part.status).toBe(206);
		expect(part.headers.get("content-range")).toBe("bytes 4-7/14");
		expect(await part.text()).toBe("VBSP");
		expect((await w.download(file, { range: "bytes=99-" })).status).toBe(416);
		const etag = part.headers.get("etag") ?? "";
		expect((await w.download(file, { "if-none-match": etag })).status).toBe(
			304
		);
	});

	itMongo("follows changed, new and removed files", async () => {
		const w = await world();
		await w.agent.connect("running");
		const { body } = await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		const reads = () =>
			w.agent.calls.filter((entry) => entry.method === "fs.readChunk").length;
		const before = reads();

		// Nothing changed: nothing is copied again.
		await w.fastDl.tick();
		await w.fastDl.idle();
		expect(reads()).toBe(before);

		w.files.set(MAP, { content: "VBSP arena two", modifiedAt: 2000 });
		w.files.delete("tf/materials/arena/wall.vmt");
		w.files.set("tf/sound/horn.wav", { content: "RIFF", modifiedAt: 1 });
		w.files.set("tf/sound/log.wav", { content: "L 01/01", modifiedAt: 1 });
		w.files.set("tf/sound/link.wav", {
			content: "RIFF",
			modifiedAt: 1,
			type: "symlink",
		});
		expect((await w.call("POST", "/sync")).status).toBe(200);
		await w.fastDl.idle();

		expect(await stored(w)).toEqual([
			"maps/cp_arena.bsp.bz2",
			"sound/horn.wav.bz2",
		]);
		const map = await w.download(`${urlOf(body)}maps/cp_arena.bsp.bz2`);
		expect(await map.text()).toBe("BZh VBSP arena two");
		const { body: after } = await w.call("GET");
		expect(after.fileCount).toBe(2);
		expect(after.skipped).toEqual([
			{ path: "tf/sound/link.wav", reason: "link" },
			{ path: "tf/sound/log.wav", reason: "content" },
		]);
	});

	itMongo("turning it off removes the files and our lines", async () => {
		const w = await world();
		await w.agent.connect("running");
		const { body } = await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		const file = `${urlOf(body)}maps/cp_arena.bsp.bz2`;
		expect((await w.download(file)).status).toBe(200);

		const off = await w.call("PUT", "", { enabled: false });
		expect(off.body).toMatchObject({ enabled: false, state: "off", url: null });
		expect((await w.download(file)).status).toBe(404);
		await w.fastDl.idle();
		expect(await stored(w)).toEqual([]);
		expect(w.files.get(CONFIG)?.content).toBe(OWN_CONFIG);
		expect(w.agent.calls.at(-1)?.params).toEqual({
			command: 'sv_downloadurl ""',
		});
		const types = await ActivityLog.find({}).sort({ _id: 1 }).lean().exec();
		expect(
			types.map((entry) => entry.type).filter((t) => t.startsWith("fastdl"))
		).toEqual(["fastdl.enabled", "fastdl.disabled"]);
	});

	itMongo("a deleted server leaves nothing public", async () => {
		const w = await world();
		await w.agent.connect("running");
		const { body } = await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		await GameServer.updateOne(
			{ _id: w.server._id },
			{ $set: { status: "deleting" } }
		).exec();
		await removeCollaboration(w.t.deps, w.serverId);
		expect(
			(await w.download(`${urlOf(body)}maps/cp_arena.bsp.bz2`)).status
		).toBe(404);
		await w.fastDl.idle();
		expect(await stored(w)).toEqual([]);
		expect(await FastDl.countDocuments({}).exec()).toBe(0);
	});

	itMongo("a cut-off run is finished by the chore", async () => {
		const w = await world();
		// Turned on while the server is offline: nothing to copy yet.
		const on = await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		expect(on.body.enabled).toBe(true);
		expect((await w.call("GET")).body.state).toBe("waiting");

		// A copy that was stored but never put on record.
		await w.store.put("maps/stray.bsp.bz2", new Blob(["x"]));
		await FastDl.updateOne({}, { $set: { storeUnsure: true } }).exec();
		await w.agent.connect("running");
		expect(await w.fastDl.tick()).toBe(1);
		await w.fastDl.idle();
		expect((await w.call("GET")).body.state).toBe("ready");
		expect(await stored(w)).toEqual([
			"maps/cp_arena.bsp.bz2",
			"materials/arena/wall.vmt.bz2",
		]);
	});

	itMongo("says when the game is not installed yet", async () => {
		const w = await world({ "readme.txt": "x" });
		await w.agent.connect("running");
		await w.call("PUT", "", { enabled: true });
		await w.fastDl.idle();
		expect((await w.call("GET")).body).toMatchObject({
			lastError: "The game files are not installed yet.",
			state: "error",
		});
	});

	itMongo("is refused where it cannot work", async () => {
		const minecraft = await world({}, { gameId: "minecraft-java" });
		expect((await minecraft.call("GET")).body.unavailable).toBe(
			"unsupported_game"
		);
		const refused = await minecraft.call("PUT", "", { enabled: true });
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("fastdl_unsupported_game");
		expect((await minecraft.call("POST", "/sync")).status).toBe(409);
		expect(await FastDl.countDocuments({}).exec()).toBe(0);
	});

	itMongo("is refused during a trial, not after it", async () => {
		const trial = {
			active: true,
			deletionWarnedAt: null,
			freeMinutesRemaining: 600,
			lastActiveAt: null,
			meteredThrough: null,
			upgradePlanId: null,
		};
		const onTrial = await world({}, { trial });
		expect((await onTrial.call("GET")).body.unavailable).toBe("trial");
		const refused = await onTrial.call("PUT", "", { enabled: true });
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("trial_server");
		// A trial that ended with an upgrade is a normal server.
		await GameServer.updateOne(
			{ _id: onTrial.server._id },
			{ $set: { trial: { ...trial, active: false } } }
		).exec();
		expect((await onTrial.call("GET")).body.unavailable).toBeNull();
	});

	itMongo("is refused on adopted servers", async () => {
		const w = await world(
			{},
			{
				adopted: {
					at: new Date("2026-12-18T04:00:00.000Z"),
					by: "ops@example.test",
					fileOwner: "1001:1001",
					unit: "tf2.service",
				},
			}
		);
		const refused = await w.call("PUT", "", { enabled: true });
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("adopted_server");
		expect(w.files.size).toBe(0);
	});

	itMongo("is refused without a public file store", async () => {
		const w = await world();
		w.t.deps.fastDl = new FastDlService({
			driver: null,
			hub: w.t.deps.hub,
			publicApiUrl: "https://api.test",
			tempRoot: join(root, "tmp"),
		});
		expect((await w.call("GET")).body.unavailable).toBe("storage");
		const refused = await w.call("PUT", "", { enabled: true });
		expect(refused.status).toBe(409);
		expect(refused.body.error?.code).toBe("fastdl_unavailable");
	});
});
