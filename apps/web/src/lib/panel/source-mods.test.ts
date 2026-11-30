/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAMES } from "@alchemy/shared/games";
import type { SourceAdmin } from "@alchemy/shared/source-admins";
import type {
	SourceFrameworkPackage,
	SourceModsResponse,
} from "@alchemy/shared/source-mods";

import {
	adminsProblem,
	frameworkAction,
	frameworkActionLabel,
	newAdmin,
	packageUpdate,
	packageVersionLabel,
	pluginTitle,
	sameAdmins,
	steamIdInputError,
	supportsSourceMods,
	withRole,
} from "./source-mods";

type Framework = NonNullable<SourceModsResponse["framework"]>;

function pkg(
	overrides: Partial<SourceFrameworkPackage> = {}
): SourceFrameworkPackage {
	return {
		id: "sourcemod",
		installed: true,
		latestVersion: "1.12.0.7264",
		name: "SourceMod",
		version: "1.12.0.7264",
		...overrides,
	};
}

function framework(overrides: Partial<Framework> = {}): Framework {
	return {
		installed: true,
		name: "SourceMod",
		packages: [pkg()],
		updateAvailable: false,
		...overrides,
	};
}

const ADMIN: SourceAdmin = {
	flags: "",
	immunity: 99,
	name: "Me",
	role: "root",
	steamId64: "76561197960287930",
};

describe("which games get the plugin tools", () => {
	test("TF2, Left 4 Dead 2 and CS2 do; Garry's Mod and Minecraft do not", () => {
		expect(supportsSourceMods(GAMES.tf2)).toBe(true);
		expect(supportsSourceMods(GAMES.l4d2)).toBe(true);
		expect(supportsSourceMods(GAMES.cs2)).toBe(true);
		expect(supportsSourceMods(GAMES.gmod)).toBe(false);
		expect(supportsSourceMods(GAMES["minecraft-java"])).toBe(false);
	});
});

describe("framework card", () => {
	test("the main button installs, updates or reinstalls", () => {
		expect(frameworkAction(framework({ installed: false }))).toBe("install");
		expect(frameworkActionLabel(framework({ installed: false }))).toBe(
			"Install SourceMod"
		);
		expect(frameworkAction(framework({ updateAvailable: true }))).toBe(
			"update"
		);
		expect(frameworkAction(framework())).toBe("reinstall");
		// A missing package always means install, also when another one is newer.
		expect(
			frameworkAction(framework({ installed: false, updateAvailable: true }))
		).toBe("install");
	});

	test("a version is only called newer for a package the panel installed", () => {
		expect(packageUpdate(pkg({ latestVersion: "1.12.0.7300" }))).toBe(
			"1.12.0.7300"
		);
		expect(packageUpdate(pkg())).toBeNull();
		// Installed by hand: the version on the server is unknown.
		expect(
			packageUpdate(pkg({ latestVersion: "1.12.0.7300", version: null }))
		).toBeNull();
		// The download site is down.
		expect(packageUpdate(pkg({ latestVersion: null }))).toBeNull();
		expect(
			packageUpdate(pkg({ installed: false, latestVersion: "1.12.0.7300" }))
		).toBeNull();
	});

	test("the version badge says what is on the server", () => {
		expect(packageVersionLabel(pkg())).toBe("1.12.0.7264");
		expect(packageVersionLabel(pkg({ version: null }))).toBe(
			"Installed by hand"
		);
		expect(packageVersionLabel(pkg({ installed: false, version: null }))).toBe(
			"Not installed"
		);
	});

	test("plugin names are shown without the file ending", () => {
		expect(pluginTitle("soap_tf2dm.smx")).toBe("soap_tf2dm");
		expect(pluginTitle("MatchZy")).toBe("MatchZy");
	});
});

describe("game admins form", () => {
	test("an empty box is not an error, a wrong id is, and so is a player already listed", () => {
		expect(steamIdInputError("", [ADMIN])).toBeNull();
		expect(steamIdInputError("   ", [ADMIN])).toBeNull();
		expect(steamIdInputError("gabelogannewell", [])).toContain("SteamID64");
		expect(steamIdInputError("STEAM_0:1:7", [ADMIN])).toBeNull();
		// The same player in another notation.
		expect(steamIdInputError("[U:1:22202]", [ADMIN])).toContain(
			"already on the list"
		);
	});

	test("a new admin gets the immunity of its role, and the name is trimmed", () => {
		expect(newAdmin(ADMIN.steamId64, "  Me  ", "root")).toEqual(ADMIN);
		expect(newAdmin(ADMIN.steamId64, "", "admin").immunity).toBe(50);
		expect(newAdmin(ADMIN.steamId64, "", "custom").immunity).toBe(0);
	});

	test("changing the role resets immunity, and custom keeps its flags only while custom", () => {
		const custom = withRole(ADMIN, "custom");
		expect(custom).toMatchObject({ immunity: 99, role: "custom" });
		const typed = { ...custom, flags: "bcd" };
		expect(withRole(typed, "reserved")).toMatchObject({
			flags: "",
			immunity: 0,
			role: "reserved",
		});
	});

	test("a custom admin without valid flags blocks saving, with the name in the message", () => {
		expect(adminsProblem([ADMIN], "sourcemod")).toBeNull();
		const problem = adminsProblem(
			[ADMIN, { ...ADMIN, flags: "", name: "Mod", role: "custom" }],
			"sourcemod"
		);
		expect(problem).toContain("Mod:");
		expect(
			adminsProblem(
				[{ ...ADMIN, flags: "@css/kick", role: "custom" }],
				"counterstrikesharp"
			)
		).toBeNull();
	});

	test("the save button only lights up when the list really changed", () => {
		expect(sameAdmins([ADMIN], [{ ...ADMIN }])).toBe(true);
		expect(sameAdmins([ADMIN], [])).toBe(false);
		expect(sameAdmins([ADMIN], [{ ...ADMIN, role: "admin" }])).toBe(false);
		expect(sameAdmins([ADMIN], [{ ...ADMIN, name: "Other" }])).toBe(false);
	});
});
