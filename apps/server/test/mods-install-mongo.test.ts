import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";

import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import type { InstallModpackResponse } from "@alchemy/shared/modpacks";
import type { InstallModResponse } from "@alchemy/shared/mods";
import mongoose from "mongoose";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { MemoryVm } from "./helpers/memory-vm";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Installing mods through the HTTP routes against MongoDB: another version
 * replaces the jar that is there, needed projects are named, and names with
 * spaces work. Also the Minecraft version a Modrinth modpack sets.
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

const CDN = "https://cdn.modrinth.com/data/LITH/versions";
const JAR = new TextEncoder().encode("jar");

function version(id: string, number: string, filename: string) {
	return {
		date_published: `2026-0${id.slice(1)}-01T00:00:00Z`,
		dependencies: [
			{ dependency_type: "required", project_id: "FAPI", version_id: null },
			{ dependency_type: "optional", project_id: "MENU", version_id: null },
		],
		files: [
			{
				filename,
				hashes: { sha1: id.slice(1).repeat(40) },
				primary: true,
				size: JAR.byteLength,
				url: `${CDN}/${id}/file.jar`,
			},
		],
		game_versions: ["1.21.4"],
		id,
		loaders: ["fabric"],
		project_id: "LITH",
		version_number: number,
	};
}

const project = (id: string, title: string) => ({
	id,
	project_type: "mod",
	slug: title.toLowerCase().replace(" ", "-"),
	title,
});
const V1 = version("V1", "1.0", "lithium-1.0.jar");
const V2 = version("V2", "2.0", "lithium-2.0.jar");
const V3 = version("V3", "3.0", "Lithium (3.0).jar");
const MODRINTH: Record<string, unknown> = {
	"/project/FAPI": project("FAPI", "Fabric API"),
	"/project/LITH": project("LITH", "Lithium"),
	"/project/LITH/version": [V3, V2, V1],
	"/project/cobble/version": [
		{
			files: [{ primary: true, size: 1000 }],
			game_versions: ["1.21.1"],
			id: "PACK2",
			loaders: ["fabric"],
			name: "Cobble 2",
		},
	],
	"/tag/game_version": [{ version: "1.21.4", version_type: "release" }],
	"/version/V1": V1,
	"/version/V2": V2,
	"/version/V3": V3,
	"/version_files": {},
};

const modrinthFetch = ((input: string | URL) => {
	const body = MODRINTH[new URL(String(input)).pathname.replace("/v2", "")];
	return Promise.resolve(
		body === undefined
			? new Response("{}", { status: 404 })
			: Response.json(body)
	);
}) as typeof fetch;

async function setup() {
	const { deps, request } = createTestApp({ fetch: modrinthFetch });
	const owner = await createUser("mods");
	const server = await createGameServer(owner.id, {
		planId: "titan",
		variables: new Map([
			["TYPE", "FABRIC"],
			["VERSION", "1.21.4"],
		]),
	});
	const id = server._id.toString();
	const vm = new MemoryVm();
	for (const name of ["V1", "V2", "V3"]) {
		vm.downloads.set(`${CDN}/${name}/file.jar`, JAR);
	}
	const agent = new FakeAgent(deps.hub, id, {
		handlers: {
			...vm.handlers,
			"config.apply": () => ({ ok: true }),
			"game.reinstall": () => ({ ok: true }),
		},
	});
	await agent.connect();
	const post = (path: string, body: unknown) =>
		request(owner, "POST", `/api/servers/${id}${path}`, body);
	const install = (versionId: string, replaces?: string) =>
		post("/mods/install", { projectId: "LITH", replaces, versionId });
	return { install, post, vm };
}

const recordedPaths = async () =>
	(await InstalledModRecord.find().lean()).map((record) => record.path).sort();

describe("mods routes", () => {
	itMongo("another version replaces the jar that is there", async () => {
		const { install, vm } = await setup();
		vm.files.set("mods/other.jar", JAR);
		expect((await install("V1")).status).toBe(200);
		expect((await install("V2")).status).toBe(200);
		expect(vm.paths()).toEqual(["mods/lithium-2.0.jar", "mods/other.jar"]);
		expect(await recordedPaths()).toEqual(["mods/lithium-2.0.jar"]);
	});

	itMongo("a jar that was turned off is replaced too", async () => {
		const { install, vm } = await setup();
		await install("V1");
		vm.files.delete("mods/lithium-1.0.jar");
		vm.files.set("mods/lithium-1.0.jar.disabled", JAR);
		expect((await install("V2")).status).toBe(200);
		expect(vm.paths()).toEqual(["mods/lithium-2.0.jar"]);
	});

	itMongo("a jar uploaded by hand is replaced when it is named", async () => {
		const { install, vm } = await setup();
		vm.files.set("mods/my lithium.jar", JAR);
		expect((await install("V2", "my lithium.jar")).status).toBe(200);
		expect(vm.paths()).toEqual(["mods/lithium-2.0.jar"]);
		// Naming the file that is installed again keeps it.
		expect((await install("V2", "lithium-2.0.jar")).status).toBe(200);
		expect(vm.paths()).toEqual(["mods/lithium-2.0.jar"]);
		expect(await recordedPaths()).toEqual(["mods/lithium-2.0.jar"]);
	});

	itMongo("a download that fails leaves the old jar", async () => {
		const { install, vm } = await setup();
		await install("V1");
		vm.downloads.clear();
		expect((await install("V2")).ok).toBe(false);
		expect(vm.paths()).toEqual(["mods/lithium-1.0.jar"]);
		expect(await recordedPaths()).toEqual(["mods/lithium-1.0.jar"]);
	});

	itMongo("two installs at once leave one jar", async () => {
		const { install, vm } = await setup();
		const answers = await Promise.all([install("V1"), install("V2")]);
		const statuses = answers.map((answer) => answer.status);
		expect(statuses).toContain(200);
		expect(statuses.every((status) => [200, 409].includes(status))).toBe(true);
		expect(vm.paths()).toHaveLength(1);
		expect(await recordedPaths()).toEqual(vm.paths());
	});

	itMongo("the answer names the projects the mod needs", async () => {
		const { install } = await setup();
		const body = (await (await install("V1")).json()) as InstallModResponse;
		expect(body.dependencies).toEqual([
			{
				dependencyType: "required",
				projectId: "FAPI",
				title: "Fabric API",
				versionId: null,
			},
		]);
	});

	itMongo("names with spaces and brackets install and remove", async () => {
		const { install, post, vm } = await setup();
		expect((await install("V3")).status).toBe(200);
		expect(vm.paths()).toEqual(["mods/Lithium_3.0_.jar"]);
		vm.files.set("mods/My Mod (1).jar", JAR);
		const removed = await post("/mods/remove", {
			fileName: "My Mod (1).jar",
		});
		expect(removed.status).toBe(200);
		expect(vm.paths()).toEqual(["mods/Lithium_3.0_.jar"]);
	});

	itMongo("a Modrinth pack sets its own Minecraft version", async () => {
		const { post } = await setup();
		const installPack = async (versionId?: string) => {
			const response = await post("/modpacks/install", {
				backup: false,
				packId: "cobble",
				source: "modrinth",
				versionId,
			});
			expect(response.status).toBe(200);
			return ((await response.json()) as InstallModpackResponse).variables;
		};
		expect(await installPack("PACK2")).toMatchObject({
			MODRINTH_VERSION: "PACK2",
			VERSION: "1.21.1",
		});
		expect((await installPack()).VERSION).toBe("LATEST");
		const server = await GameServer.findOne().lean();
		expect(JSON.stringify(server?.variables)).toContain('"VERSION":"LATEST"');
	});
});
