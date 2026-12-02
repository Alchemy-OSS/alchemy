import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { DatapackTarget } from "@alchemy/shared/datapacks";
import { datapackFacets } from "@alchemy/shared/datapacks";

import {
	datapackInstallTimeoutMs,
	datapackTargetOf,
	datapackVersions,
	installDatapack,
	listInstalledDatapacks,
	moveIntoPlace,
	planDatapackInstall,
	requireDatapackTarget,
} from "../src/services/datapacks";
import { ModrinthClient } from "../src/services/modrinth";
import { rpcTimeoutFor } from "../src/tunnel/rpc";
import { AgentRpcFailure } from "./helpers/fake-agent";
import { MemoryVm } from "./helpers/memory-vm";

/** Datapacks (parity gap 21) without MongoDB: target, plan, checks, client. */

const ZIP = new TextEncoder().encode("PK fake datapack bytes");
const ZIP_SHA1 = createHash("sha1").update(ZIP).digest("hex");
const CDN = "https://cdn.modrinth.com/data/TERRA/versions";

const target: DatapackTarget = {
	directory: "world/datapacks",
	gameVersion: "1.21.4",
	world: "world",
};

function upstreamVersion(overrides: Record<string, unknown> = {}) {
	return {
		date_published: "2026-01-01T00:00:00Z",
		dependencies: [],
		downloads: 5,
		files: [
			{
				filename: "Terralith_1.21_v2.5.8.zip",
				hashes: { sha1: ZIP_SHA1, sha512: "b".repeat(128) },
				primary: true,
				size: ZIP.byteLength,
				url: `${CDN}/V2/Terralith_1.21_v2.5.8.zip`,
			},
		],
		game_versions: ["1.21.4"],
		id: "V2",
		loaders: ["datapack"],
		name: "Terralith 2.5.8",
		project_id: "TERRA",
		version_number: "2.5.8",
		version_type: "release",
		...overrides,
	};
}

function fileOf(overrides: Record<string, unknown>) {
	return [{ ...upstreamVersion().files[0], ...overrides }];
}

function fakeModrinth(routes: Record<string, unknown>) {
	const urls: URL[] = [];
	const fetchImpl = ((input: string | URL) => {
		const url = new URL(String(input));
		urls.push(url);
		const body = routes[url.pathname.replace("/v2", "")];
		return Promise.resolve(
			body === undefined
				? new Response("{}", { status: 404 })
				: Response.json(body)
		);
	}) as typeof fetch;
	return {
		client: new ModrinthClient({ fetch: fetchImpl, userAgent: "test-agent" }),
		urls,
	};
}

const terralith = {
	"/project/TERRA": {
		id: "TERRA",
		project_type: "mod",
		slug: "terralith",
		title: "Terralith",
	},
	"/project/TERRA/version": [upstreamVersion()],
	"/tag/game_version": [{ version: "1.21.4", version_type: "release" }],
};

describe("datapack target of a server", () => {
	test("the active world and version, on any server type", async () => {
		const { client } = fakeModrinth(terralith);
		expect(
			await datapackTargetOf(client, {
				gameId: "minecraft-java",
				variables: new Map([
					["LEVEL", "survival"],
					["TYPE", "VANILLA"],
					["VERSION", "1.21"],
				]),
			})
		).toEqual({
			directory: "survival/datapacks",
			gameVersion: "1.21",
			world: "survival",
		});
		const latest = await requireDatapackTarget(client, {
			gameId: "minecraft-java",
			variables: new Map([["TYPE", "PAPER"]]),
		});
		expect(latest.gameVersion).toBe("1.21.4");
	});

	test("other games are refused with datapacks_unsupported", async () => {
		const { client, urls } = fakeModrinth(terralith);
		await expect(
			requireDatapackTarget(client, { gameId: "cs2", variables: new Map() })
		).rejects.toMatchObject({ code: "datapacks_unsupported", status: 409 });
		expect(urls).toHaveLength(0);
	});
});

describe("modrinth client for datapacks", () => {
	test("search sends the datapack facets, versions the datapack loader", async () => {
		const { client, urls } = fakeModrinth({
			...terralith,
			"/search": { hits: [], limit: 20, offset: 0, total_hits: 0 },
		});
		await client.search({ facets: datapackFacets(target) }, { query: "terra" });
		expect(JSON.parse(urls[0]?.searchParams.get("facets") ?? "")).toEqual([
			["project_type:datapack"],
			["versions:1.21.4"],
		]);
		expect(urls[0]?.searchParams.get("query")).toBe("terra");
		const versions = await datapackVersions(client, "TERRA", target);
		expect(versions.map((version) => version.id)).toEqual(["V2"]);
		expect(urls[1]?.searchParams.get("loaders")).toBe('["datapack"]');
		expect(urls[1]?.searchParams.get("game_versions")).toBe('["1.21.4"]');
	});
});

describe("datapack install plan", () => {
	test("newest version for the server into the world's datapacks folder", async () => {
		const { client } = fakeModrinth(terralith);
		const plan = await planDatapackInstall(client, target, {
			projectId: "TERRA",
			replaces: "Terralith_1.21_v2.5.7.zip",
		});
		expect(plan.path).toBe("world/datapacks/Terralith_1.21_v2.5.8.zip");
		expect(plan.replaces).toBe("world/datapacks/Terralith_1.21_v2.5.7.zip");
		expect(plan.file.sha1).toBe(ZIP_SHA1);
		const same = await planDatapackInstall(client, target, {
			projectId: "TERRA",
			replaces: "Terralith_1.21_v2.5.8.zip",
		});
		expect(same.replaces).toBeNull();
	});

	const refusals: [string, Record<string, unknown>, number][] = [
		["another project's version", { project_id: "OTHER" }, 400],
		["another Minecraft version", { game_versions: ["1.20.1"] }, 400],
		["a mod, not a datapack", { loaders: ["fabric"] }, 400],
		[
			"a host outside the allow-list",
			{ files: fileOf({ url: "https://evil.example/x.zip" }) },
			400,
		],
		[
			"a file over the size cap",
			{ files: fileOf({ size: 600 * 1024 * 1024 }) },
			413,
		],
		["a file without a checksum", { files: fileOf({ hashes: {} }) }, 400],
		["a jar only", { files: fileOf({ filename: "terralith.jar" }) }, 400],
	];
	for (const [label, overrides, status] of refusals) {
		test(`refuses ${label}`, async () => {
			const { client } = fakeModrinth({
				...terralith,
				"/version/BAD": upstreamVersion({ id: "BAD", ...overrides }),
			});
			await expect(
				planDatapackInstall(client, target, {
					projectId: "TERRA",
					versionId: "BAD",
				})
			).rejects.toMatchObject({ status });
		});
	}

	test("404 when no version supports the server", async () => {
		const { client } = fakeModrinth({
			...terralith,
			"/project/TERRA/version": [],
		});
		await expect(
			planDatapackInstall(client, target, { projectId: "TERRA" })
		).rejects.toMatchObject({ status: 404 });
	});
});

describe("datapack download check", () => {
	test("a file that does not match Modrinth's sha1 is deleted, never renamed", async () => {
		const { client } = fakeModrinth(terralith);
		const plan = await planDatapackInstall(client, target, {
			projectId: "TERRA",
		});
		const vm = new MemoryVm();
		vm.downloads.set(plan.file.url, new TextEncoder().encode("tampered"));
		vm.files.set("world/datapacks/Terralith_1.21_v2.5.7.zip", ZIP);
		await expect(
			installDatapack(
				{ hub: vm.hub, serverId: "s1", userId: "u1" },
				{
					...plan,
					replaces: "world/datapacks/Terralith_1.21_v2.5.7.zip",
				}
			)
		).rejects.toMatchObject({ code: "download_mismatch", status: 502 });
		expect(vm.paths()).toEqual(["world/datapacks/Terralith_1.21_v2.5.7.zip"]);
		expect(vm.calls.map((call) => call.method)).not.toContain("fs.rename");
	});

	test("a failed download leaves nothing behind and reports the agent error", async () => {
		const { client } = fakeModrinth(terralith);
		const plan = await planDatapackInstall(client, target, {
			projectId: "TERRA",
		});
		const vm = new MemoryVm();
		await expect(
			installDatapack({ hub: vm.hub, serverId: "s1", userId: "u1" }, plan)
		).rejects.toMatchObject({ code: "internal" });
		expect(vm.paths()).toEqual([]);
	});
});

describe("installed datapacks without records", () => {
	test("a world that has no datapacks folder yet lists nothing", async () => {
		const { client } = fakeModrinth(terralith);
		const vm = new MemoryVm();
		vm.files.set("world/level.dat", ZIP);
		expect(
			await listInstalledDatapacks(
				{ hub: vm.hub, modrinth: client, serverId: "s1" },
				target
			)
		).toEqual([]);
	});

	test("downloads in progress, hidden and other files are not datapacks", async () => {
		const { client } = fakeModrinth(terralith);
		const vm = new MemoryVm();
		vm.files.set("world/datapacks/a.zip.download", ZIP);
		vm.files.set("world/datapacks/readme.txt", ZIP);
		vm.files.set("world/datapacks/.cache/x", ZIP);
		expect(
			await listInstalledDatapacks(
				{ hub: vm.hub, modrinth: client, serverId: "s1" },
				target
			)
		).toEqual([]);
	});
});

describe("datapack replaced in place", () => {
	const path = "world/datapacks/Terralith_1.21_v2.5.8.zip";
	const part = `${path}.download`;
	const OLD = new TextEncoder().encode("old pack");

	test("a reinstall of the same name swaps the file and leaves no leftovers", async () => {
		const vm = new MemoryVm();
		vm.files.set(path, OLD);
		vm.files.set(part, ZIP);
		await moveIntoPlace(vm.hub, "s1", part, path);
		expect(vm.paths()).toEqual([path]);
		expect(vm.files.get(path)).toEqual(ZIP);
	});

	test("when the new file cannot be moved in, the old one is put back", async () => {
		const vm = new MemoryVm();
		vm.files.set(path, OLD);
		vm.files.set(part, ZIP);
		const rename = vm.handlers["fs.rename"];
		vm.handlers["fs.rename"] = (params) => {
			if ((params as { from: string }).from === part) {
				throw new AgentRpcFailure("internal", "disk full");
			}
			return rename?.(params);
		};
		await expect(moveIntoPlace(vm.hub, "s1", part, path)).rejects.toMatchObject(
			{ code: "internal" }
		);
		expect(vm.files.get(path)).toEqual(OLD);
		expect(vm.paths()).toEqual([path, part]);
	});

	test("the install request stays open long enough to hash a large zip", async () => {
		const { client } = fakeModrinth(terralith);
		const plan = await planDatapackInstall(client, target, {
			projectId: "TERRA",
		});
		const small = datapackInstallTimeoutMs(plan);
		const large = datapackInstallTimeoutMs({
			...plan,
			file: { ...plan.file, size: 512 * 1024 * 1024 },
		});
		expect(small).toBeGreaterThanOrEqual(rpcTimeoutFor("fs.pull"));
		// 1024 chunks of 512 KB read one after another.
		expect(large - small).toBeGreaterThanOrEqual(1023 * 1000);
	});
});
