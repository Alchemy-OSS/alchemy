import { describe, expect, test } from "bun:test";
import type { InstalledDatapack } from "@alchemy/shared/datapacks";

import {
	datapackInstallInput,
	datapackTitle,
	datapackVersionsCopy,
	installedVersionIds,
} from "./datapacks";

function pack(
	fileName: string,
	modrinth: InstalledDatapack["modrinth"] = null
): InstalledDatapack {
	return {
		fileName,
		folder: !fileName.endsWith(".zip"),
		modifiedAt: 0,
		modrinth,
		path: `world/datapacks/${fileName}`,
		sizeBytes: 10,
	};
}

const terralith = pack("Terralith_1.21_v2.5.7.zip", {
	projectId: "TERRA",
	title: "Terralith",
	versionId: "V1",
	versionNumber: "2.5.7",
});
const handmade = pack("my-pack");

describe("datapacks panel helpers", () => {
	test("installing a project that is already there replaces its file", () => {
		expect(datapackInstallInput([handmade, terralith], "TERRA", "V2")).toEqual({
			projectId: "TERRA",
			replaces: "Terralith_1.21_v2.5.7.zip",
			versionId: "V2",
		});
		expect(datapackInstallInput([handmade, terralith], "OTHER")).toEqual({
			projectId: "OTHER",
		});
	});

	test("titles: Modrinth title, else the name without .zip", () => {
		expect(datapackTitle(terralith)).toBe("Terralith");
		expect(datapackTitle(pack("Stairs.ZIP"))).toBe("Stairs");
		expect(datapackTitle(handmade)).toBe("my-pack");
	});

	test("installed version ids skip packs added by hand", () => {
		expect([...installedVersionIds([handmade, terralith])]).toEqual(["V1"]);
	});
});

describe("versions dialog copy", () => {
	test("names the server's Minecraft version when it is fixed", () => {
		const copy = datapackVersionsCopy("1.21.4", "Terralith");
		expect(copy.description).toContain("Only versions for Minecraft 1.21.4");
		expect(copy.empty).toBe("Terralith has no datapack for Minecraft 1.21.4.");
	});

	test("never claims a filter when the server follows the latest release", () => {
		const copy = datapackVersionsCopy(null, "Terralith");
		expect(copy.description).not.toContain("Only versions");
		expect(copy.description).toContain("every Minecraft version");
		expect(copy.empty).toBe("Terralith has no datapack versions.");
	});
});
