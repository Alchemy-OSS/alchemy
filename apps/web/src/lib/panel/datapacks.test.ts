import { describe, expect, test } from "bun:test";
import type { InstalledDatapack } from "@alchemy/shared/datapacks";

import {
	datapackInstallInput,
	datapackTitle,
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
