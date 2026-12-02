/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAMES } from "@alchemy/shared/games";
import type { ModpackPreflight } from "@alchemy/shared/modpacks";
import type { InstalledMod } from "@alchemy/shared/mods";
import {
	canInstallModpack,
	currentModpack,
	diskBar,
	memoryBar,
	modpackSources,
} from "./modpacks";
import {
	installedProjectKeys,
	installedTitle,
	projectKey,
	projectPageUrl,
} from "./mods";
import {
	asServerType,
	initialVersionChoice,
	needsDowngradeConfirmation,
	sameSelection,
} from "./versions";
import {
	isImportableWorldFile,
	uniqueWorldName,
	uploadedWorldPath,
	worldArchiveExtension,
	worldNameFromFile,
} from "./worlds";

describe("versions (F7)", () => {
	test("types and initial choice", () => {
		expect(asServerType("paper")).toBe("PAPER");
		expect(asServerType("MODRINTH")).toBeNull();
		expect(initialVersionChoice("")).toBe("LATEST");
		expect(initialVersionChoice("latest")).toBe("LATEST");
		expect(initialVersionChoice("snapshot")).toBe("SNAPSHOT");
		expect(initialVersionChoice("1.21.4")).toBe("1.21.4");
	});

	test("downgrades with the 2026 version scheme", () => {
		expect(needsDowngradeConfirmation("26.3", "1.21.11", "26.3")).toBe(true);
		expect(needsDowngradeConfirmation("1.21.11", "26.1", "26.3")).toBe(false);
		expect(needsDowngradeConfirmation("26.3", "LATEST", "26.1")).toBe(true);
		expect(needsDowngradeConfirmation("26.3", "SNAPSHOT", "26.3")).toBe(false);
		expect(needsDowngradeConfirmation(null, "1.18", "26.3")).toBe(false);
	});

	test("unchanged selection", () => {
		expect(
			sameSelection(
				{ configured: "", type: "paper" },
				{ type: "PAPER", version: "LATEST" }
			)
		).toBe(true);
		expect(
			sameSelection(
				{ configured: "1.21.4", type: "PAPER" },
				{ type: "PURPUR", version: "1.21.4" }
			)
		).toBe(false);
	});
});

describe("modpacks and plugin sources (F6)", () => {
	const preflight: ModpackPreflight = {
		disk: { freeBytes: 10 * 1024 ** 3, ok: true, requiredBytes: 2 * 1024 ** 3 },
		memory: {
			availableMb: 4096,
			ok: false,
			recommendedMb: 8192,
			requiredMb: 6144,
			suggestedPlanId: "blaze",
		},
		ok: false,
		version: null,
		warnings: [],
	};

	test("CurseForge only with the platform key", () => {
		expect(modpackSources({ curseforge: false })).toEqual(["modrinth", "ftb"]);
		expect(modpackSources({ curseforge: true })).toContain("curseforge");
	});

	test("reads the current pack from the variables", () => {
		const game = GAMES["minecraft-java"];
		expect(currentModpack(game, {})).toBeNull();
		expect(
			currentModpack(game, { FTB_MODPACK_ID: "79", TYPE: "FTBA" })
		).toEqual({ packId: "79", source: "ftb", versionId: null });
		expect(
			currentModpack(game, {
				CF_FILE_ID: "123",
				CF_SLUG: "all-the-mods-10",
				TYPE: "AUTO_CURSEFORGE",
			})
		).toEqual({
			packId: "all-the-mods-10",
			source: "curseforge",
			versionId: "123",
		});
	});

	test("preflight bars and the install gate", () => {
		const memory = memoryBar(preflight);
		expect(memory.ok).toBe(false);
		expect(memory.percent).toBe(100);
		expect(memory.text).toContain("8 GB (recommended)");
		expect(diskBar(preflight)?.percent).toBe(20);
		expect(
			diskBar({
				...preflight,
				disk: { freeBytes: null, ok: true, requiredBytes: 1 },
			})
		).toBeNull();
		expect(canInstallModpack(preflight, false)).toBe(false);
		expect(canInstallModpack(preflight, true)).toBe(true);
		expect(
			canInstallModpack(
				{ ...preflight, disk: { ...preflight.disk, ok: false } },
				true
			)
		).toBe(false);
	});

	test("project links and installed detection across sources", () => {
		expect(
			projectPageUrl({
				projectId: "EngineHub/WorldEdit",
				slug: "WorldEdit",
				source: "hangar",
			})
		).toBe("https://hangar.papermc.io/EngineHub/WorldEdit");
		expect(
			projectPageUrl({
				projectId: "28140",
				slug: "luckperms",
				source: "spiget",
			})
		).toBe("https://www.spigotmc.org/resources/28140/");
		expect(projectPageUrl({ projectId: "P", slug: "sodium" })).toBe(
			"https://modrinth.com/project/sodium"
		);
		const mod: InstalledMod = {
			disabled: false,
			fileName: "LuckPerms.jar",
			modifiedAt: 0,
			modrinth: null,
			path: "plugins/LuckPerms.jar",
			sizeBytes: 1,
			source: {
				kind: "spiget",
				projectId: "28140",
				title: "LuckPerms",
				versionId: "1",
				versionNumber: "5.4",
			},
		};
		const keys = installedProjectKeys([mod]);
		expect(keys.has(projectKey({ projectId: "28140", source: "spiget" }))).toBe(
			true
		);
		expect(keys.has(projectKey({ projectId: "28140" }))).toBe(false);
		expect(installedTitle(mod)).toBe("LuckPerms");
	});
});

describe("worlds (F8)", () => {
	test("archive extensions, longest first", () => {
		expect(worldArchiveExtension("World.TAR.GZ")).toBe(".tar.gz");
		expect(worldArchiveExtension("world.rar")).toBeNull();
		expect(isImportableWorldFile("a.mcworld", "minecraft-java")).toBe(false);
		expect(isImportableWorldFile("a.mcworld", "minecraft-bedrock")).toBe(true);
		expect(isImportableWorldFile("a.zip", "minecraft-java")).toBe(true);
	});

	test("safe and unique names", () => {
		expect(worldNameFromFile("My World (1).zip")).toBe("My World 1");
		expect(worldNameFromFile("..hidden.tar.gz")).toBe("hidden");
		expect(worldNameFromFile("$$$.zip")).toBe("imported-world");
		expect(uniqueWorldName("world", ["World", "world-2"])).toBe("world-3");
		expect(uniqueWorldName("fresh", ["world"])).toBe("fresh");
		expect(uploadedWorldPath("a.zip", undefined)).toBe("uploads/a.zip");
		expect(uploadedWorldPath("a.zip", ["uploads/a (1).zip"])).toBe(
			"uploads/a (1).zip"
		);
	});
});
