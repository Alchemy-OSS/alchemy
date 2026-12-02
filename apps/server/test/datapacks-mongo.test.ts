import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { createHash } from "node:crypto";

import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import type {
	InstallDatapackResponse,
	InstalledDatapacksResponse,
} from "@alchemy/shared/datapacks";
import mongoose from "mongoose";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { MemoryVm } from "./helpers/memory-vm";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Datapacks (parity gap 21) through the HTTP routes against MongoDB: install
 * with the checksum check, update replacing the old zip, list joined with
 * install records, remove. Member permissions are covered for every route
 * by `authz-matrix.test.ts` (the routes are in `API_ROUTES`).
 */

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
			ActivityLog.deleteMany({}),
			GameServer.deleteMany({}),
			InstalledModRecord.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const CDN = "https://cdn.modrinth.com/data/TERRA/versions";
const encoder = new TextEncoder();
const OLD_ZIP = encoder.encode("terralith 2.5.7");
const NEW_ZIP = encoder.encode("terralith 2.5.8");
const sha1 = (bytes: Uint8Array) =>
	createHash("sha1").update(bytes).digest("hex");

function version(id: string, number: string, bytes: Uint8Array) {
	return {
		date_published: `2026-0${number === "2.5.8" ? 2 : 1}-01T00:00:00Z`,
		dependencies: [],
		files: [
			{
				filename: `Terralith_1.21_v${number}.zip`,
				hashes: { sha1: sha1(bytes) },
				primary: true,
				size: bytes.byteLength,
				url: `${CDN}/${id}/Terralith_1.21_v${number}.zip`,
			},
		],
		game_versions: ["1.21.4"],
		id,
		loaders: ["datapack"],
		project_id: "TERRA",
		version_number: number,
	};
}

const MODRINTH: Record<string, unknown> = {
	"/project/TERRA": {
		id: "TERRA",
		project_type: "mod",
		slug: "terralith",
		title: "Terralith",
	},
	"/project/TERRA/version": [
		version("V2", "2.5.8", NEW_ZIP),
		version("V1", "2.5.7", OLD_ZIP),
	],
	"/tag/game_version": [{ version: "1.21.4", version_type: "release" }],
	"/version_files": {},
	"/version/V1": version("V1", "2.5.7", OLD_ZIP),
};

const modrinthFetch = ((input: string | URL) => {
	const body = MODRINTH[new URL(String(input)).pathname.replace("/v2", "")];
	return Promise.resolve(
		body === undefined
			? new Response("{}", { status: 404 })
			: Response.json(body)
	);
}) as typeof fetch;

async function setup(variables: [string, string][] = []) {
	const { deps, request } = createTestApp({ fetch: modrinthFetch });
	const owner = await createUser("datapacks");
	const server = await createGameServer(owner.id, {
		variables: new Map([["VERSION", "1.21.4"], ...variables]),
	});
	const id = server._id.toString();
	const vm = new MemoryVm();
	vm.downloads.set(`${CDN}/V1/Terralith_1.21_v2.5.7.zip`, OLD_ZIP);
	vm.downloads.set(`${CDN}/V2/Terralith_1.21_v2.5.8.zip`, NEW_ZIP);
	const agent = new FakeAgent(deps.hub, id, { handlers: vm.handlers });
	await agent.connect();
	const call = (method: string, path: string, body?: unknown) =>
		request(owner, method, `/api/servers/${id}${path}`, body);
	return { agent, call, vm };
}

describe("datapacks routes", () => {
	itMongo("install, list, update and remove in the active world", async () => {
		const { call, vm } = await setup([["LEVEL", "survival"]]);

		const installed = await call("POST", "/datapacks/install", {
			projectId: "TERRA",
			versionId: "V1",
		});
		expect(installed.status).toBe(200);
		const first = (await installed.json()) as InstallDatapackResponse;
		expect(first.reloadRequired).toBe(true);
		expect(first.datapack.path).toBe(
			"survival/datapacks/Terralith_1.21_v2.5.7.zip"
		);
		expect(vm.paths()).toEqual([
			"survival/datapacks/Terralith_1.21_v2.5.7.zip",
		]);

		vm.files.set("survival/datapacks/handmade/pack.mcmeta", OLD_ZIP);
		const listed = (await (
			await call("GET", "/datapacks")
		).json()) as InstalledDatapacksResponse;
		expect(listed.target?.directory).toBe("survival/datapacks");
		expect(
			listed.datapacks.map((pack) => [
				pack.fileName,
				pack.folder,
				pack.modrinth?.versionNumber ?? null,
			])
		).toEqual([
			["handmade", true, null],
			["Terralith_1.21_v2.5.7.zip", false, "2.5.7"],
		]);

		const updated = await call("POST", "/datapacks/install", {
			projectId: "TERRA",
			replaces: "Terralith_1.21_v2.5.7.zip",
		});
		expect(updated.status).toBe(200);
		expect(vm.paths()).toEqual([
			"survival/datapacks/Terralith_1.21_v2.5.8.zip",
			"survival/datapacks/handmade/pack.mcmeta",
		]);
		const records = await InstalledModRecord.find().lean();
		expect(records.map((record) => record.versionNumber)).toEqual(["2.5.8"]);

		const removed = await call("POST", "/datapacks/remove", {
			fileName: "handmade",
		});
		expect(removed.status).toBe(200);
		expect(vm.paths()).toEqual([
			"survival/datapacks/Terralith_1.21_v2.5.8.zip",
		]);
		const types = (await ActivityLog.find().lean()).map((entry) => entry.type);
		expect(types.sort()).toEqual([
			"mods.datapack.install",
			"mods.datapack.install",
			"mods.datapack.remove",
		]);
	});

	itMongo(
		"a tampered download is refused and nothing is recorded",
		async () => {
			const { call, vm } = await setup();
			vm.downloads.set(
				`${CDN}/V2/Terralith_1.21_v2.5.8.zip`,
				encoder.encode("not the file Modrinth lists")
			);
			const response = await call("POST", "/datapacks/install", {
				projectId: "TERRA",
			});
			expect(response.status).toBe(502);
			expect(vm.paths()).toEqual([]);
			expect(await InstalledModRecord.countDocuments()).toBe(0);
		}
	);

	itMongo("other games get a reason, not a datapacks folder", async () => {
		const { request } = createTestApp({ fetch: modrinthFetch });
		const owner = await createUser("cs");
		const server = await createGameServer(owner.id, { gameId: "cs2" });
		const list = await request(
			owner,
			"GET",
			`/api/servers/${server._id}/datapacks`
		);
		expect(((await list.json()) as InstalledDatapacksResponse).target).toBe(
			null
		);
		const install = await request(
			owner,
			"POST",
			`/api/servers/${server._id}/datapacks/install`,
			{ projectId: "TERRA" }
		);
		expect(install.status).toBe(409);
	});

	itMongo("paths in names are refused before the VM is asked", async () => {
		const { agent, call } = await setup();
		const response = await call("POST", "/datapacks/remove", {
			fileName: "../level.dat",
		});
		expect(response.status).toBe(400);
		expect(
			agent.calls.filter((entry) => entry.method.startsWith("fs."))
		).toEqual([]);
	});
});
