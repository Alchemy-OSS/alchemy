import { describe, expect, test } from "bun:test";

import {
	catalogFor,
	detectArchiveLayout,
	dropFileVersion,
	FRAMEWORK_PACKAGES,
	frameworkOwnedDirs,
	githubAssetUrl,
	isAllowedSourceModUrl,
	isRemovablePluginPath,
	isSafeArchiveName,
	isSafePluginName,
	isUserConfigPath,
	type LayoutEntry,
	METAMOD_GAMEINFO_LINE,
	METAMOD_HOOK_END,
	METAMOD_HOOK_START,
	parseSourceModState,
	patchGameInfo,
	planLayout,
	SOURCE_MOD_CATALOG,
	type SourceModTarget,
	sourceModsUnsupportedReason,
	sourceModTargetFor,
	unpatchGameInfo,
	withMetamodHook,
	withoutMetamodHook,
} from "./source-mods";

function target(gameId: "cs2" | "l4d2" | "tf2"): SourceModTarget {
	const found = sourceModTargetFor(gameId);
	if (!found) {
		throw new Error(`${gameId} has no target`);
	}
	return found;
}

const dir = (name: string): LayoutEntry => ({ name, type: "directory" });
const file = (name: string): LayoutEntry => ({ name, type: "file" });

describe("source mod targets", () => {
	test("TF2 keeps SourceMod under the game folder", () => {
		expect(target("tf2")).toEqual({
			addonsDir: "tf/addons",
			disabledDir: "tf/addons/sourcemod/plugins/disabled",
			framework: "sourcemod",
			frameworkDir: "tf/addons/sourcemod",
			gameDir: "tf",
			pluginsDir: "tf/addons/sourcemod/plugins",
		});
	});

	test("Left 4 Dead 2 has only the addons folder on its data volume", () => {
		const l4d2 = target("l4d2");
		expect(l4d2.addonsDir).toBe("");
		expect(l4d2.gameDir).toBeNull();
		expect(l4d2.pluginsDir).toBe("sourcemod/plugins");
	});

	test("CS2 uses CounterStrikeSharp, not SourceMod", () => {
		const cs2 = target("cs2");
		expect(cs2.framework).toBe("counterstrikesharp");
		expect(cs2.pluginsDir).toBe("game/csgo/addons/counterstrikesharp/plugins");
	});

	test("games without a plugin framework have no target", () => {
		expect(sourceModTargetFor("minecraft-java")).toBeNull();
		expect(sourceModTargetFor("gmod")).toBeNull();
		expect(sourceModsUnsupportedReason("gmod")).toContain("Workshop");
	});
});

describe("download allowlist", () => {
	test("reads the version from an AlliedModders build name", () => {
		expect(
			dropFileVersion("sourcemod-1.12.0-git7264-linux.tar.gz\n", "sourcemod")
		).toBe("1.12.0.7264");
		expect(
			dropFileVersion("mmsource-2.0.0-git1494-linux.tar.gz", "mmsource")
		).toBe("2.0.0.1494");
	});

	test("refuses a build name that is not the wanted Linux build", () => {
		expect(
			dropFileVersion("mmsource-1.12.0-git1231-linux.tar.gz", "sourcemod")
		).toBeNull();
		expect(
			dropFileVersion("sourcemod-1.12.0-git7264-windows.zip", "sourcemod")
		).toBeNull();
		expect(
			dropFileVersion("<html>502 Bad Gateway</html>", "sourcemod")
		).toBeNull();
		expect(
			dropFileVersion("../sourcemod-1.12.0-git7264-linux.tar.gz", "sourcemod")
		).toBeNull();
	});

	test("accepts the official build folders and catalog releases", () => {
		expect(
			isAllowedSourceModUrl(
				"https://sm.alliedmods.net/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz"
			)
		).toBe(true);
		expect(
			isAllowedSourceModUrl(
				"https://mms.alliedmods.net/mmsdrop/2.0/mmsource-2.0.0-git1494-linux.tar.gz"
			)
		).toBe(true);
		expect(
			isAllowedSourceModUrl(
				"https://github.com/erikminekus/SM-RIPEXT/releases/download/1.3.2/sm-ripext-1.3.2-linux.zip"
			)
		).toBe(true);
	});

	test.each([
		[
			"plain http",
			"http://sm.alliedmods.net/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz",
		],
		[
			"another port",
			"https://sm.alliedmods.net:8443/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz",
		],
		[
			"credentials",
			"https://user:pw@sm.alliedmods.net/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz",
		],
		[
			"a query string",
			"https://sm.alliedmods.net/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz?x=1",
		],
		[
			"a Metamod build on the SourceMod host",
			"https://sm.alliedmods.net/mmsdrop/1.12/mmsource-1.12.0-git1231-linux.tar.gz",
		],
		[
			"a look-alike host",
			"https://sm.alliedmods.net.evil.example/smdrop/1.12/sourcemod-1.12.0-git7264-linux.tar.gz",
		],
		[
			"a repository that is not in the catalog",
			"https://github.com/someone/else/releases/download/v1/plugin.zip",
		],
		[
			"a source archive instead of a release asset",
			"https://github.com/ErikMinekus/sm-ripext/archive/refs/heads/main.zip",
		],
		[
			"a path that climbs out of the release",
			"https://github.com/ErikMinekus/sm-ripext/releases/download/1.3.2/%2e%2e/x.zip",
		],
		["a private address", "https://169.254.169.254/latest/meta-data"],
		["not a URL", "sm.alliedmods.net/smdrop"],
	])("refuses %s", (_label, url) => {
		expect(isAllowedSourceModUrl(url)).toBe(false);
	});

	test("every catalog entry and framework package resolves to an allowed URL", () => {
		for (const entry of SOURCE_MOD_CATALOG) {
			expect(
				isAllowedSourceModUrl(githubAssetUrl(entry.repo, "v1.2.3", "asset.zip"))
			).toBe(true);
		}
		for (const pkg of Object.values(FRAMEWORK_PACKAGES).flat()) {
			if (pkg.source.kind === "alliedmods") {
				const name = `${pkg.source.prefix}-1.0.0-git1-linux.tar.gz`;
				expect(isAllowedSourceModUrl(`${pkg.source.base}/${name}`)).toBe(true);
			}
		}
	});

	test("catalog ids are unique and each entry belongs to a game that can load it", () => {
		const ids = SOURCE_MOD_CATALOG.map((entry) => entry.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(catalogFor("tf2", target("tf2")).length).toBeGreaterThan(1);
		// TF2-only entries are not offered to Left 4 Dead 2 or CS2.
		expect(catalogFor("l4d2", target("l4d2")).map((entry) => entry.id)).toEqual(
			["sm-ripext"]
		);
		expect(catalogFor("cs2", target("cs2"))).toEqual([]);
	});

	test("archive names for the staging folder cannot be paths", () => {
		expect(isSafeArchiveName("soap.zip")).toBe(true);
		expect(isSafeArchiveName("sourcemod-1.12.0-git7264-linux.tar.gz")).toBe(
			true
		);
		expect(isSafeArchiveName("../soap.zip")).toBe(false);
		expect(isSafeArchiveName("a/b.zip")).toBe(false);
		expect(isSafeArchiveName(".hidden.zip")).toBe(false);
		expect(isSafeArchiveName("plugin.exe")).toBe(false);
	});
});

describe("plugin names", () => {
	test("a SourceMod plugin is one .smx file name", () => {
		expect(isSafePluginName("soap_tf2dm.smx", "sourcemod")).toBe(true);
		expect(isSafePluginName("../admin-flatfile.smx", "sourcemod")).toBe(false);
		expect(isSafePluginName("disabled/x.smx", "sourcemod")).toBe(false);
		expect(isSafePluginName("x.smx/..", "sourcemod")).toBe(false);
		expect(isSafePluginName(".smx", "sourcemod")).toBe(false);
		expect(isSafePluginName("admins_simple.ini", "sourcemod")).toBe(false);
	});

	test("a CounterStrikeSharp plugin is one folder name, never the disabled folder", () => {
		expect(isSafePluginName("MatchZy", "counterstrikesharp")).toBe(true);
		expect(isSafePluginName("disabled", "counterstrikesharp")).toBe(false);
		expect(isSafePluginName("..", "counterstrikesharp")).toBe(false);
		expect(isSafePluginName("a/b", "counterstrikesharp")).toBe(false);
	});
});

describe("archive layouts", () => {
	// Top level of sourcemod-1.12.0-git7264-linux.tar.gz.
	const sourcemod = [dir("addons"), dir("cfg")];

	test("the SourceMod build goes into the game folder on TF2", () => {
		expect(detectArchiveLayout(sourcemod, "sourcemod")).toBe("game");
		expect(planLayout("game", sourcemod, target("tf2"))).toEqual({
			moves: [
				{ from: "addons", to: "tf/addons", type: "directory" },
				{ from: "cfg", to: "tf/cfg", type: "directory" },
			],
			skipped: [],
		});
	});

	test("on Left 4 Dead 2 the addons folder is the data root and cfg has no place", () => {
		expect(planLayout("game", sourcemod, target("l4d2"))).toEqual({
			moves: [{ from: "addons", to: "", type: "directory" }],
			skipped: ["cfg"],
		});
	});

	test("an archive of sourcemod folders goes into the framework folder", () => {
		const entries = [dir("plugins"), dir("scripting"), file("README.md")];
		expect(detectArchiveLayout(entries, "sourcemod")).toBe("framework");
		expect(planLayout("framework", entries, target("tf2"))).toEqual({
			moves: [
				{
					from: "plugins",
					to: "tf/addons/sourcemod/plugins",
					type: "directory",
				},
				{
					from: "scripting",
					to: "tf/addons/sourcemod/scripting",
					type: "directory",
				},
			],
			skipped: ["README.md"],
		});
	});

	test("loose plugin and config files go to plugins and cfg", () => {
		const entries = [
			file("tf2attributes.smx"),
			file("etf2l.cfg"),
			file("x.inc"),
		];
		expect(detectArchiveLayout(entries, "sourcemod")).toBe("loose");
		expect(planLayout("loose", entries, target("tf2")).moves).toEqual([
			{
				from: "tf2attributes.smx",
				to: "tf/addons/sourcemod/plugins/tf2attributes.smx",
				type: "file",
			},
			{ from: "etf2l.cfg", to: "tf/cfg/etf2l.cfg", type: "file" },
		]);
		// No cfg folder on the Left 4 Dead 2 data volume.
		expect(planLayout("loose", entries, target("l4d2")).skipped).toContain(
			"etf2l.cfg"
		);
	});

	test("league config packs bring their whitelists along, read-me files stay out", () => {
		// etf2l_configs.zip is a flat list of .cfg and whitelist .txt files.
		const entries = [
			file("etf2l_6v6.cfg"),
			file("etf2l_whitelist_6v6.txt"),
			file("README.txt"),
			file("LICENSE"),
		];
		const plan = planLayout("loose", entries, target("tf2"));
		expect(plan.moves.map((move) => move.to)).toEqual([
			"tf/cfg/etf2l_6v6.cfg",
			"tf/cfg/etf2l_whitelist_6v6.txt",
		]);
		expect(plan.skipped).toEqual(["README.txt", "LICENSE"]);
	});

	test("one wrapping folder is followed, anything else is not recognised", () => {
		expect(detectArchiveLayout([dir("soap-4.5.0")], "sourcemod")).toBe(
			"wrapped"
		);
		expect(
			detectArchiveLayout(
				[dir("one"), dir("two"), file("notes.txt")],
				"sourcemod"
			)
		).toBeNull();
		expect(detectArchiveLayout([], "sourcemod")).toBeNull();
	});

	test("a symlink in an archive is never moved", () => {
		const entries: LayoutEntry[] = [
			dir("addons"),
			{ name: "cfg", type: "symlink" },
		];
		expect(planLayout("game", entries, target("tf2")).skipped).toEqual(["cfg"]);
	});
});

describe("what an install may overwrite or delete", () => {
	test("a customer's configuration is kept", () => {
		const tf2 = target("tf2");
		for (const path of [
			"tf/addons/sourcemod/configs/admins_simple.ini",
			"tf/addons/sourcemod/configs/sql-init-scripts/mysql/create_admins.sql",
			"tf/addons/sourcemod/data/sqlite/clientprefs-sqlite.sq3",
			"tf/addons/metamod/metaplugins.ini",
			"tf/cfg/sourcemod/sourcemod.cfg",
			"tf/cfg/server.cfg",
			"tf/cfg/mapcycle.txt",
		]) {
			expect(isUserConfigPath(path, tf2)).toBe(true);
		}
	});

	test("plugins, binaries and league configs are replaced", () => {
		const tf2 = target("tf2");
		for (const path of [
			"tf/addons/sourcemod/plugins/basebans.smx",
			"tf/addons/sourcemod/bin/sourcemod.logic.so",
			"tf/addons/sourcemod/gamedata/sm-tf2.games.txt",
			"tf/cfg/etf2l_6v6.cfg",
			"tf/cfg/rgl/server.cfg",
			"tf/addons/sourcemod/configs",
		]) {
			expect(isUserConfigPath(path, tf2)).toBe(false);
		}
	});

	test("on Left 4 Dead 2 the same rules apply from the data root", () => {
		const l4d2 = target("l4d2");
		expect(isUserConfigPath("sourcemod/configs/core.cfg", l4d2)).toBe(true);
		expect(isUserConfigPath("metamod/metaplugins.ini", l4d2)).toBe(true);
		expect(isUserConfigPath("sourcemod/plugins/x.smx", l4d2)).toBe(false);
	});

	test("an update replaces only folders no other plugin writes to", () => {
		expect(frameworkOwnedDirs(target("tf2"))).toEqual([
			"tf/addons/sourcemod/bin",
			"tf/addons/metamod/bin",
		]);
		const owned = frameworkOwnedDirs(target("cs2"));
		expect(owned).toContain("game/csgo/addons/counterstrikesharp/dotnet");
		expect(owned).not.toContain("game/csgo/addons/counterstrikesharp/plugins");
		expect(owned).not.toContain("game/csgo/addons/counterstrikesharp/configs");
	});

	test("a catalog removal only deletes below the content folders", () => {
		const tf2 = target("tf2");
		expect(
			isRemovablePluginPath("tf/addons/sourcemod/plugins/soap_tf2dm.smx", tf2)
		).toBe(true);
		expect(isRemovablePluginPath("tf/addons/sourcemod/data/soap/", tf2)).toBe(
			false
		);
		expect(isRemovablePluginPath("tf/cfg/etf2l_6v6.cfg", tf2)).toBe(true);
		expect(isRemovablePluginPath("tf/maps/cp_process_f12.bsp", tf2)).toBe(true);
	});

	test("an add-on's own loader in the addons folder goes too, Metamod's never", () => {
		const tf2 = target("tf2");
		// The RGL pack ships SrcTV+ as addons/srctvplus.vdf and .so.
		expect(isRemovablePluginPath("tf/addons/srctvplus.vdf", tf2)).toBe(true);
		expect(isRemovablePluginPath("tf/addons/srctvplus.so", tf2)).toBe(true);
		expect(isRemovablePluginPath("srctvplus.so", target("l4d2"))).toBe(true);
		expect(isRemovablePluginPath("tf/addons/metamod.vdf", tf2)).toBe(false);
		expect(isRemovablePluginPath("tf/addons/metamod_x64.vdf", tf2)).toBe(false);
		expect(isRemovablePluginPath("tf/addons/.alchemy-mods.json", tf2)).toBe(
			false
		);
		expect(isRemovablePluginPath("tf/addons/metamod", tf2)).toBe(false);
		// Not in the addons folder itself.
		expect(isRemovablePluginPath("tf/bin/server.so", tf2)).toBe(false);
		expect(isRemovablePluginPath("tf/srcds.so", tf2)).toBe(false);
	});

	test.each([
		["the plugins folder itself", "tf/addons/sourcemod/plugins/"],
		["the framework folder", "tf/addons/sourcemod"],
		["the game folder", "tf"],
		["the cfg folder", "tf/cfg"],
		[
			"a path that climbs out",
			"tf/addons/sourcemod/plugins/../../../../server.cfg",
		],
		["an absolute path", "/etc/passwd"],
		["a Windows style path", "tf\\addons\\sourcemod\\plugins\\x.smx"],
		["the admin list", "tf/addons/sourcemod/configs/admins_simple.ini"],
		["the server's own config", "tf/cfg/server.cfg"],
		["a file outside the game", "steamapps/appmanifest_232250.acf"],
		["nothing", ""],
	])("a catalog removal never deletes %s", (_label, path) => {
		expect(isRemovablePluginPath(path, target("tf2"))).toBe(false);
	});
});

describe("install record", () => {
	test("a missing or damaged record starts empty", () => {
		const empty = { packages: {}, plugins: {}, v: 1 as const };
		expect(parseSourceModState(null)).toEqual(empty);
		expect(parseSourceModState("not json")).toEqual(empty);
		expect(parseSourceModState('{"v":2,"packages":{}}')).toEqual(empty);
		expect(
			parseSourceModState('{"v":1,"plugins":{"x":{"files":"all"}}}')
		).toEqual(empty);
	});

	test("a written record reads back the same", () => {
		const state = {
			packages: { sourcemod: { installedAt: 5, version: "1.12.0.7264" } },
			plugins: {
				"soap-tf2dm": {
					files: ["tf/addons/sourcemod/plugins/soap_tf2dm.smx"],
					installedAt: 6,
					version: "4.5.0",
				},
			},
			v: 1 as const,
		};
		expect(parseSourceModState(JSON.stringify(state))).toEqual(state);
	});
});

describe("CS2 gameinfo.gi", () => {
	const GAMEINFO = [
		'"GameInfo"',
		"{",
		"\tFileSystem",
		"\t{",
		"\t\tSearchPaths",
		"\t\t{",
		"\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override",
		"",
		"\t\t\tGame\tcsgo",
		"\t\t\tGame\tcsgo_imported",
		"\t\t}",
		"\t}",
		"}",
		"",
	].join("\n");

	test("Metamod is listed once, before the game's own search path", () => {
		const patched = patchGameInfo(GAMEINFO);
		expect(patched?.changed).toBe(true);
		const lines = patched?.content.split("\n") ?? [];
		const metamod = lines.indexOf(METAMOD_GAMEINFO_LINE);
		expect(metamod).toBe(
			lines.findIndex((line) => line.includes("Game_LowViolence")) + 1
		);
		expect(metamod).toBeLessThan(lines.indexOf("\t\t\tGame\tcsgo"));
		// A second run changes nothing.
		expect(patchGameInfo(patched?.content ?? "")).toEqual({
			changed: false,
			content: patched?.content ?? "",
		});
	});

	test("Windows line endings are kept", () => {
		const crlf = GAMEINFO.replaceAll("\n", "\r\n");
		const patched = patchGameInfo(crlf);
		expect(patched?.content).toContain(
			`csgo_lv // Perfect World content override\r\n${METAMOD_GAMEINFO_LINE}\r\n`
		);
		expect(unpatchGameInfo(patched?.content ?? "")).toBe(crlf);
	});

	test("a file without the expected line is not written", () => {
		expect(patchGameInfo('"GameInfo"\n{\n}\n')).toBeNull();
	});

	test("removing the line gives back the original file", () => {
		expect(unpatchGameInfo(patchGameInfo(GAMEINFO)?.content ?? "")).toBe(
			GAMEINFO
		);
		expect(unpatchGameInfo(GAMEINFO)).toBe(GAMEINFO);
	});
});

describe("CS2 pre.sh hook", () => {
	test("a server without pre.sh gets a script with the hook", () => {
		const script = withMetamodHook(null);
		expect(script.startsWith("#!/bin/bash\n")).toBe(true);
		expect(script).toContain(METAMOD_HOOK_START);
		expect(script.endsWith(`${METAMOD_HOOK_END}\n`)).toBe(true);
	});

	test("the customer's own lines stay, and the hook is added once", () => {
		const own = '#!/bin/bash\necho "my own hook"\n';
		const once = withMetamodHook(own);
		expect(once.startsWith(own)).toBe(true);
		expect(withMetamodHook(once)).toBe(once);
		expect(once.split(METAMOD_HOOK_START).length).toBe(2);
	});

	test("removing the hook gives back the customer's script", () => {
		const own = '#!/bin/bash\necho "my own hook"\n';
		expect(withoutMetamodHook(withMetamodHook(own))).toBe(own);
		expect(withoutMetamodHook(own)).toBe(own);
	});

	test("lines the customer added after the hook stay", () => {
		const edited = `${withMetamodHook("#!/bin/bash\n")}echo after\n`;
		expect(withoutMetamodHook(edited)).toBe("#!/bin/bash\necho after\n");
		expect(withMetamodHook(edited)).toContain("echo after\n");
	});
});
