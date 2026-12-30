import { describe, expect, test } from "bun:test";

import { modpackGameVersion } from "./modpacks";

describe("modpackGameVersion", () => {
	test("Modrinth: the chosen build's Minecraft version, else LATEST", () => {
		expect(
			modpackGameVersion({ source: "modrinth", versionId: "V1" }, "1.21.1")
		).toEqual({ VERSION: "1.21.1" });
		expect(
			modpackGameVersion({ source: "modrinth", versionId: "V1" }, null)
		).toEqual({ VERSION: "LATEST" });
		expect(
			modpackGameVersion({ source: "modrinth", versionId: null }, "1.21.1")
		).toEqual({ VERSION: "LATEST" });
	});

	test("CurseForge and FTB pick the version themselves", () => {
		expect(
			modpackGameVersion({ source: "curseforge", versionId: "1" }, "1.21.1")
		).toEqual({});
		expect(
			modpackGameVersion({ source: "ftb", versionId: "1" }, "1.21.1")
		).toEqual({});
	});
});
