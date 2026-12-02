import { describe, expect, test } from "bun:test";

import {
	DATAPACK_PATH,
	DatapackSearchQuerySchema,
	datapackFacets,
	datapackFile,
	datapackReloadCommand,
	datapackTargetFor,
	InstallDatapackInputSchema,
	isDatapackCompatible,
	isDatapackEntry,
	isSafeDatapackName,
	RemoveDatapackInputSchema,
	safeDatapackFileName,
} from "./datapacks";
import type { ModFile } from "./mods";

function file(overrides: Partial<ModFile> = {}): ModFile {
	return {
		filename: "Terralith_1.21_v2.5.8.zip",
		primary: true,
		sha1: "a".repeat(40),
		sha512: "",
		size: 1000,
		url: "https://cdn.modrinth.com/data/x/versions/y/Terralith_1.21_v2.5.8.zip",
		...overrides,
	};
}

describe("datapack target", () => {
	test("active world from LEVEL, default world", () => {
		expect(datapackTargetFor("minecraft-java", { VERSION: "1.21.4" })).toEqual({
			directory: "world/datapacks",
			gameVersion: "1.21.4",
			world: "world",
		});
		expect(
			datapackTargetFor("minecraft-java", {
				LEVEL: "survival",
				VERSION: "1.21",
			})
		).toEqual({
			directory: "survival/datapacks",
			gameVersion: "1.21",
			world: "survival",
		});
		expect(
			datapackTargetFor("minecraft-java", { LEVEL: "  ", VERSION: "1.21" })
				?.world
		).toBe("world");
	});

	test("every server type, LATEST resolves, snapshots have no filter", () => {
		expect(
			datapackTargetFor("minecraft-java", { TYPE: "VANILLA" }, "1.21.4")
				?.gameVersion
		).toBe("1.21.4");
		expect(
			datapackTargetFor("minecraft-java", {
				TYPE: "MODRINTH",
				VERSION: "LATEST",
			})?.gameVersion
		).toBeNull();
		expect(
			datapackTargetFor("minecraft-java", { VERSION: "SNAPSHOT" }, "1.21.4")
				?.gameVersion
		).toBeNull();
	});

	test("other games and unsafe world names have none", () => {
		expect(datapackTargetFor("minecraft-bedrock", {})).toBeNull();
		expect(datapackTargetFor("cs2", {})).toBeNull();
		expect(datapackTargetFor("minecraft-java", { LEVEL: "../etc" })).toBeNull();
		expect(datapackTargetFor("minecraft-java", { LEVEL: "a/b" })).toBeNull();
	});
});

describe("datapack search and versions", () => {
	test("facets: project type plus version", () => {
		expect(
			datapackFacets({
				directory: "world/datapacks",
				gameVersion: "1.21.4",
				world: "world",
			})
		).toEqual([["project_type:datapack"], ["versions:1.21.4"]]);
		expect(
			datapackFacets({
				directory: "world/datapacks",
				gameVersion: null,
				world: "world",
			})
		).toEqual([["project_type:datapack"]]);
	});

	test("query has no plugin source", () => {
		const parsed = DatapackSearchQuerySchema.parse({ query: "terra" });
		expect(parsed).toEqual({
			limit: 20,
			offset: 0,
			query: "terra",
			sort: "relevance",
		});
	});

	test("compatible: datapack loader and the Minecraft version", () => {
		const version = {
			gameVersions: ["1.21.3", "1.21.4"],
			loaders: ["datapack", "fabric"],
		};
		expect(isDatapackCompatible(version, { gameVersion: "1.21.4" })).toBe(true);
		expect(isDatapackCompatible(version, { gameVersion: "1.20.1" })).toBe(
			false
		);
		expect(isDatapackCompatible(version, { gameVersion: null })).toBe(true);
		expect(
			isDatapackCompatible(
				{ gameVersions: ["1.21.4"], loaders: ["fabric"] },
				{ gameVersion: "1.21.4" }
			)
		).toBe(false);
	});

	test("file: the zip, primary first", () => {
		const jar = file({ filename: "pack-mod.jar", primary: true });
		const zip = file({ primary: false });
		expect(datapackFile({ files: [jar, zip] })).toBe(zip);
		const primaryZip = file({ filename: "b.zip", primary: true });
		expect(datapackFile({ files: [zip, primaryZip] })).toBe(primaryZip);
		expect(datapackFile({ files: [jar] })).toBeNull();
		expect(datapackFile({ files: [] })).toBeNull();
	});
});

describe("datapack names", () => {
	test("safe file names from Modrinth names", () => {
		expect(safeDatapackFileName("Terralith_1.21_v2.5.8.zip")).toBe(
			"Terralith_1.21_v2.5.8.zip"
		);
		expect(safeDatapackFileName("My Pack (1.21).zip")).toBe(
			"My_Pack_1.21_.zip"
		);
		expect(safeDatapackFileName("..hidden.zip")).toBe("hidden.zip");
		expect(safeDatapackFileName("../../evil.zip")).toBe("_.._evil.zip");
		expect(safeDatapackFileName("PACK.ZIP")).toBe("PACK.zip");
		expect(safeDatapackFileName("mod.jar")).toBeNull();
		expect(safeDatapackFileName(`${"a".repeat(300)}.zip`)?.length).toBe(200);
	});

	test("names inside the datapacks folder", () => {
		expect(isSafeDatapackName("Terralith.zip")).toBe(true);
		expect(isSafeDatapackName("My pack")).toBe(true);
		expect(isSafeDatapackName("")).toBe(false);
		expect(isSafeDatapackName(".hidden")).toBe(false);
		expect(isSafeDatapackName("..")).toBe(false);
		expect(isSafeDatapackName("a/b.zip")).toBe(false);
		expect(isSafeDatapackName(String.raw`a\b.zip`)).toBe(false);
		expect(isSafeDatapackName(" padded")).toBe(false);
	});

	test("entries the game loads", () => {
		expect(isDatapackEntry({ name: "a.zip", type: "file" })).toBe(true);
		expect(isDatapackEntry({ name: "pack", type: "directory" })).toBe(true);
		expect(isDatapackEntry({ name: "a.zip.download", type: "file" })).toBe(
			false
		);
		expect(isDatapackEntry({ name: "notes.txt", type: "file" })).toBe(false);
		expect(isDatapackEntry({ name: ".cache", type: "directory" })).toBe(false);
	});

	test("inputs refuse paths", () => {
		expect(
			RemoveDatapackInputSchema.safeParse({ fileName: "../world/level.dat" })
				.success
		).toBe(false);
		expect(
			RemoveDatapackInputSchema.safeParse({ fileName: "pack.zip" }).success
		).toBe(true);
		expect(
			InstallDatapackInputSchema.safeParse({
				projectId: "terralith",
				replaces: "a/b.zip",
			}).success
		).toBe(false);
		expect(
			InstallDatapackInputSchema.safeParse({ projectId: "terralith" }).success
		).toBe(true);
	});
});

describe("datapack reload", () => {
	test("plugin servers use the namespaced vanilla reload", () => {
		expect(datapackReloadCommand({ TYPE: "PAPER" })).toBe("minecraft:reload");
		expect(datapackReloadCommand({ TYPE: "purpur" })).toBe("minecraft:reload");
		expect(datapackReloadCommand({ TYPE: "VANILLA" })).toBe("reload");
		expect(datapackReloadCommand({ TYPE: "FABRIC" })).toBe("reload");
		expect(datapackReloadCommand({ TYPE: "MODRINTH" })).toBe("reload");
	});
});

describe("datapack paths", () => {
	test("tell datapack records from mod and plugin records", () => {
		expect(DATAPACK_PATH.test("world/datapacks/Terralith.zip")).toBe(true);
		expect(DATAPACK_PATH.test("survival/datapacks/handmade")).toBe(true);
		expect(DATAPACK_PATH.test("mods/sodium.jar")).toBe(false);
		expect(DATAPACK_PATH.test("plugins/datapacks-helper.jar")).toBe(false);
	});
});
