import { describe, expect, test } from "bun:test";

import {
	METAMOD_GAMEINFO_LINE,
	METAMOD_HOOK_START,
	parseSourceModState,
} from "@alchemy/shared/source-mods";

import {
	installFramework,
	readAdmins,
	refreshPlugins,
	removeFramework,
	removePlugin,
	saveAdmins,
	sourceModStatus,
	togglePlugin,
} from "../src/services/source-mods";
import { RpcError } from "../src/tunnel/rpc";
import { FakeVm, type Files } from "./helpers/fake-source-vm";
import {
	depsOf,
	METAMOD_ARCHIVE,
	MMS_BASE,
	MMS_FILE,
	noStaging,
	SM,
	SM_BASE,
	SM_FILE,
	SM_NEXT_FILE,
	sourcemodArchive,
	TF2,
	TF2_UPSTREAM,
	targetOf,
	tf2Vm,
	type Upstream,
} from "./helpers/source-mod-fixtures";

/**
 * SourceMod / CounterStrikeSharp installs against an in-memory data volume
 * (helpers/fake-source-vm.ts). No network, no database. The catalog is in
 * source-mod-catalog.test.ts.
 */

const MMS2_BASE = "https://mms.alliedmods.net/mmsdrop/2.0";
const MMS2_FILE = "mmsource-2.0.0-git1494-linux.tar.gz";
const CSS_ASSET = "counterstrikesharp-with-runtime-linux-1.0.381.zip";
const CSS_URL = `https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v1.0.381/${CSS_ASSET}`;
const CSS_ARCHIVE: Files = {
	"addons/counterstrikesharp/api/CounterStrikeSharp.API.dll": "api",
	"addons/counterstrikesharp/configs/admins.example.json": "{}",
	"addons/counterstrikesharp/dotnet/dotnet": "runtime",
	"addons/counterstrikesharp/plugins/README.txt": "readme",
	"addons/metamod/counterstrikesharp.vdf": "vdf",
};

describe("framework install", () => {
	test("a first install on TF2 puts Metamod and SourceMod in the game folder", async () => {
		const vm = tf2Vm();
		const result = await installFramework(depsOf(vm), TF2);

		expect(result.packages).toEqual([
			{ id: "metamod", name: "Metamod:Source", version: "1.12.0.1231" },
			{ id: "sourcemod", name: "SourceMod", version: "1.12.0.7264" },
		]);
		expect(result.restartRequired).toBe(true);
		expect(vm.pulled()).toEqual([
			`${MMS_BASE}/${MMS_FILE}`,
			`${SM_BASE}/${SM_FILE}`,
		]);
		expect(vm.read("tf/addons/metamod.vdf")).toBe("vdf");
		expect(vm.read("tf/addons/metamod/sourcemod.vdf")).toBe("7264");
		expect(vm.read(`${SM}/plugins/basebans.smx`)).toBe("7264");
		expect(vm.read(`${SM}/plugins/disabled/mapchooser.smx`)).toBe("7264");
		expect(vm.read("tf/cfg/sourcemod/sourcemod.cfg")).toBe("cfg 7264");
		// The server's own config is not part of any package and stays.
		expect(vm.read("tf/cfg/server.cfg")).toBe("hostname mine");
		expect(noStaging(vm)).toBe(true);

		const state = parseSourceModState(
			vm.read("tf/addons/.alchemy-mods.json") ?? null
		);
		expect(state.packages).toEqual({
			metamod: { installedAt: 1000, version: "1.12.0.1231" },
			sourcemod: { installedAt: 1000, version: "1.12.0.7264" },
		});
	});

	test("an update keeps settings, added plugins and which plugins are on", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		// What a customer does between two versions.
		vm.write(`${SM}/configs/admins_simple.ini`, '"STEAM_0:1:2" "99:z"');
		vm.write("tf/cfg/sourcemod/sourcemod.cfg", "sm_vote_delay 5");
		vm.write("tf/addons/metamod/metaplugins.ini", "addons/custom/custom");
		vm.write(`${SM}/plugins/custom.smx`, "mine");
		vm.write(`${SM}/extensions/rip.ext.so`, "third party");
		vm.write(`${SM}/translations/de/custom.phrases.txt`, "third party");
		vm.move(
			`${SM}/plugins/funvotes.smx`,
			`${SM}/plugins/disabled/funvotes.smx`
		);
		vm.move(
			`${SM}/plugins/disabled/mapchooser.smx`,
			`${SM}/plugins/mapchooser.smx`
		);

		const result = await installFramework(
			depsOf(vm, {
				...TF2_UPSTREAM,
				latest: { [MMS_BASE]: MMS_FILE, [SM_BASE]: SM_NEXT_FILE },
			}),
			TF2
		);

		expect(result.packages[1]?.version).toBe("1.12.0.7300");
		// Settings stay; a config file that is new in the build is added.
		expect(vm.read(`${SM}/configs/admins_simple.ini`)).toBe(
			'"STEAM_0:1:2" "99:z"'
		);
		expect(vm.read(`${SM}/configs/core.cfg`)).toBe("core 7264");
		expect(vm.read(`${SM}/configs/new-in-7300.cfg`)).toBe("new");
		expect(vm.read("tf/cfg/sourcemod/sourcemod.cfg")).toBe("sm_vote_delay 5");
		expect(vm.read("tf/addons/metamod/metaplugins.ini")).toBe(
			"addons/custom/custom"
		);
		expect(result.notes).toEqual([
			"Metamod:Source: your settings were kept (1 config file).",
			"SourceMod: your settings were kept (3 config files).",
		]);
		// The framework itself is the new build.
		expect(vm.read(`${SM}/bin/sourcemod.logic.so`)).toBe("7300");
		expect(vm.read(`${SM}/extensions/sdktools.ext.so`)).toBe("7300");
		expect(vm.read(`${SM}/plugins/basebans.smx`)).toBe("7300");
		expect(vm.read(`${SM}/translations/common.phrases.txt`)).toBe("7300");
		expect(vm.read(`${SM}/translations/de/common.phrases.txt`)).toBe("7300");
		// Files of other plugins stay.
		expect(vm.read(`${SM}/plugins/custom.smx`)).toBe("mine");
		expect(vm.read(`${SM}/extensions/rip.ext.so`)).toBe("third party");
		expect(vm.read(`${SM}/translations/de/custom.phrases.txt`)).toBe(
			"third party"
		);
		// A plugin that was switched off stays off, one switched on stays on.
		expect(vm.read(`${SM}/plugins/disabled/funvotes.smx`)).toBe("7300");
		expect(vm.has(`${SM}/plugins/funvotes.smx`)).toBe(false);
		expect(vm.read(`${SM}/plugins/mapchooser.smx`)).toBe("7300");
		expect(vm.has(`${SM}/plugins/disabled/mapchooser.smx`)).toBe(false);
		expect(noStaging(vm)).toBe(true);
	});

	test("on Left 4 Dead 2 the files land in the addons volume and cfg is left out", async () => {
		const vm = new FakeVm();
		vm.archives.set(`${SM_BASE}/${SM_FILE}`, sourcemodArchive("7264"));
		vm.archives.set(`${MMS_BASE}/${MMS_FILE}`, METAMOD_ARCHIVE);

		const result = await installFramework(depsOf(vm), targetOf("l4d2"));

		expect(vm.read("metamod.vdf")).toBe("vdf");
		expect(vm.read("sourcemod/plugins/basebans.smx")).toBe("7264");
		expect(vm.read("metamod/sourcemod.vdf")).toBe("7264");
		expect(vm.paths().some((path) => path.startsWith("addons/"))).toBe(false);
		expect(vm.paths().some((path) => path.startsWith("cfg/"))).toBe(false);
		expect(result.notes).toContain(
			"SourceMod: the cfg folder was left out, because this server's data does not include it."
		);
		expect(noStaging(vm)).toBe(true);
	});

	test("nothing is downloaded when one of the download sites is down", async () => {
		const vm = tf2Vm();
		const install = installFramework(
			depsOf(vm, { latest: { [MMS_BASE]: MMS_FILE }, releases: {} }),
			TF2
		);
		await expect(install).rejects.toMatchObject({
			code: "alliedmods_unavailable",
			status: 502,
		});
		expect(vm.pulled()).toEqual([]);
		expect(vm.paths()).toEqual(["tf/cfg/server.cfg"]);
	});

	test("a build name that is not a SourceMod build is refused", async () => {
		const vm = tf2Vm();
		for (const name of [
			"<html>maintenance</html>",
			"../../evil-1.12.0-git1-linux.tar.gz",
			"sourcemod-1.12.0-git7264-windows.zip",
		]) {
			const install = installFramework(
				depsOf(vm, {
					latest: { [MMS_BASE]: MMS_FILE, [SM_BASE]: name },
					releases: {},
				}),
				TF2
			);
			await expect(install).rejects.toMatchObject({
				code: "upstream_invalid",
				status: 502,
			});
		}
		expect(vm.pulled()).toEqual([]);
	});

	test("a failed download leaves no staging folder behind", async () => {
		const vm = tf2Vm();
		vm.archives.delete(`${SM_BASE}/${SM_FILE}`);
		await expect(installFramework(depsOf(vm), TF2)).rejects.toBeInstanceOf(
			RpcError
		);
		expect(noStaging(vm)).toBe(true);
	});

	test("removing the framework deletes it and its record, not the game's files", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		await removeFramework(depsOf(vm), TF2);
		expect(vm.paths()).toEqual([
			"tf/cfg/server.cfg",
			"tf/cfg/sourcemod/sourcemod.cfg",
		]);
		// Removing it again is not an error.
		await removeFramework(depsOf(vm), TF2);
	});
});

describe("CS2", () => {
	const CS2 = targetOf("cs2");
	const GAMEINFO =
		"\t\t\tGame_LowViolence\tcsgo_lv // Perfect World content override\n\n\t\t\tGame\tcsgo\n";
	const UPSTREAM: Upstream = {
		latest: { [MMS2_BASE]: MMS2_FILE },
		releases: {
			"roflmuffin/CounterStrikeSharp": {
				assets: [
					{ name: "counterstrikesharp-linux-1.0.381.zip" },
					{ name: "counterstrikesharp-with-runtime-windows-1.0.381.zip" },
					{ name: CSS_ASSET },
				],
				tag_name: "v1.0.381",
			},
		},
	};

	function cs2Vm(files: Files): FakeVm {
		const vm = new FakeVm(files);
		vm.archives.set(`${MMS2_BASE}/${MMS2_FILE}`, METAMOD_ARCHIVE);
		vm.archives.set(CSS_URL, CSS_ARCHIVE);
		return vm;
	}

	test("installs Metamod 2 and the Linux build with the runtime, and switches Metamod on", async () => {
		const vm = cs2Vm({
			"game/csgo/gameinfo.gi": GAMEINFO,
			"pre.sh": "#!/bin/bash\necho mine\n",
		});
		const result = await installFramework(depsOf(vm, UPSTREAM), CS2);

		expect(vm.pulled()).toEqual([`${MMS2_BASE}/${MMS2_FILE}`, CSS_URL]);
		expect(result.packages.map((pkg) => pkg.version)).toEqual([
			"2.0.0.1494",
			"1.0.381",
		]);
		expect(
			vm.read(
				"game/csgo/addons/counterstrikesharp/api/CounterStrikeSharp.API.dll"
			)
		).toBe("api");
		expect(vm.read("game/csgo/addons/metamod/counterstrikesharp.vdf")).toBe(
			"vdf"
		);
		expect(vm.read("game/csgo/gameinfo.gi")).toContain(METAMOD_GAMEINFO_LINE);
		const hook = vm.read("pre.sh") ?? "";
		expect(hook.startsWith("#!/bin/bash\necho mine\n")).toBe(true);
		expect(hook).toContain(METAMOD_HOOK_START);
		expect(result.notes).toEqual([]);
	});

	test("before the game is installed the hook switches Metamod on at the next start", async () => {
		const vm = cs2Vm({});
		const result = await installFramework(depsOf(vm, UPSTREAM), CS2);
		expect(result.notes.join(" ")).toContain("next time the server starts");
		expect(vm.read("pre.sh")).toContain(METAMOD_HOOK_START);
		expect(vm.calls).toContainEqual({
			method: "fs.chmod",
			params: { mode: "755", path: "pre.sh" },
		});
	});

	test("a gameinfo.gi the panel does not understand is not written", async () => {
		const vm = cs2Vm({ "game/csgo/gameinfo.gi": '"GameInfo"\n{\n}\n' });
		const result = await installFramework(depsOf(vm, UPSTREAM), CS2);
		expect(vm.read("game/csgo/gameinfo.gi")).toBe('"GameInfo"\n{\n}\n');
		expect(result.notes.join(" ")).toContain("Add the line by hand");
	});

	test("removing it gives back gameinfo.gi and the customer's pre.sh", async () => {
		const vm = cs2Vm({
			"game/csgo/gameinfo.gi": GAMEINFO,
			"pre.sh": "#!/bin/bash\necho mine\n",
		});
		await installFramework(depsOf(vm, UPSTREAM), CS2);
		await removeFramework(depsOf(vm, UPSTREAM), CS2);
		expect(vm.paths()).toEqual(["game/csgo/gameinfo.gi", "pre.sh"]);
		expect(vm.read("game/csgo/gameinfo.gi")).toBe(GAMEINFO);
		expect(vm.read("pre.sh")).toBe("#!/bin/bash\necho mine\n");
	});

	test("a release without the Linux runtime build is refused before any download", async () => {
		const vm = cs2Vm({});
		const install = installFramework(
			depsOf(vm, {
				...UPSTREAM,
				releases: {
					"roflmuffin/CounterStrikeSharp": {
						assets: [{ name: "counterstrikesharp-windows-1.0.381.zip" }],
						tag_name: "v1.0.381",
					},
				},
			}),
			CS2
		);
		await expect(install).rejects.toMatchObject({ code: "upstream_invalid" });
		expect(vm.pulled()).toEqual([]);
	});
});

describe("plugins", () => {
	test("switching a plugin off moves it to the disabled folder, and back", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		await togglePlugin(depsOf(vm), TF2, {
			disabled: true,
			name: "funvotes.smx",
		});
		expect(vm.has(`${SM}/plugins/funvotes.smx`)).toBe(false);
		expect(vm.read(`${SM}/plugins/disabled/funvotes.smx`)).toBe("7264");

		const status = await sourceModStatus(depsOf(vm), "tf2", TF2);
		expect(
			status.plugins.map((plugin) => [plugin.name, plugin.disabled])
		).toEqual([
			["basebans.smx", false],
			["funvotes.smx", true],
			["mapchooser.smx", true],
		]);

		await togglePlugin(depsOf(vm), TF2, {
			disabled: false,
			name: "funvotes.smx",
		});
		expect(vm.read(`${SM}/plugins/funvotes.smx`)).toBe("7264");
	});

	test("a name that is a path is refused before anything is sent to the server", async () => {
		const vm = tf2Vm();
		for (const name of [
			"../configs/admins_simple.ini",
			"disabled/../../bin/sourcemod.logic.so",
			"admins_simple.ini",
			"",
		]) {
			await expect(
				togglePlugin(depsOf(vm), TF2, { disabled: true, name })
			).rejects.toMatchObject({ status: 400 });
			await expect(removePlugin(depsOf(vm), TF2, name)).rejects.toMatchObject({
				status: 400,
			});
		}
		expect(vm.calls).toEqual([]);
	});

	test("removing a plugin finds it in either folder and says when it is not there", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		await removePlugin(depsOf(vm), TF2, "mapchooser.smx");
		expect(vm.has(`${SM}/plugins/disabled/mapchooser.smx`)).toBe(false);
		await expect(
			removePlugin(depsOf(vm), TF2, "mapchooser.smx")
		).rejects.toMatchObject({ status: 404 });
	});

	test("a running SourceMod server can load plugin changes without a restart", async () => {
		const vm = tf2Vm();
		expect(await refreshPlugins(depsOf(vm), TF2)).toBe(false);
		vm.running = true;
		expect(await refreshPlugins(depsOf(vm), TF2)).toBe(true);
		expect(vm.commands).toEqual(["sm plugins refresh"]);
		// CounterStrikeSharp has no such command.
		expect(await refreshPlugins(depsOf(vm), targetOf("cs2"))).toBe(false);
	});
});

describe("status", () => {
	test("before an install it offers the framework and lists no plugins", async () => {
		const status = await sourceModStatus(depsOf(tf2Vm()), "tf2", TF2);
		expect(status.framework).toMatchObject({
			installed: false,
			name: "SourceMod",
			updateAvailable: false,
		});
		expect(status.framework?.packages).toEqual([
			{
				id: "metamod",
				installed: false,
				latestVersion: "1.12.0.1231",
				name: "Metamod:Source",
				version: null,
			},
			{
				id: "sourcemod",
				installed: false,
				latestVersion: "1.12.0.7264",
				name: "SourceMod",
				version: null,
			},
		]);
		expect(status.plugins).toEqual([]);
		expect(status.catalog.map((item) => item.id)).toContain("soap-tf2dm");
	});

	test("it shows a newer build, and still answers when the download sites are down", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);

		const newer = await sourceModStatus(
			depsOf(vm, {
				latest: { [MMS_BASE]: MMS_FILE, [SM_BASE]: SM_NEXT_FILE },
				releases: {},
			}),
			"tf2",
			TF2
		);
		expect(newer.framework?.installed).toBe(true);
		expect(newer.framework?.updateAvailable).toBe(true);

		const offline = await sourceModStatus(
			depsOf(vm, { latest: {}, releases: {} }),
			"tf2",
			TF2
		);
		expect(offline.framework?.installed).toBe(true);
		expect(offline.framework?.updateAvailable).toBe(false);
		expect(offline.framework?.packages[1]).toMatchObject({
			latestVersion: null,
			version: "1.12.0.7264",
		});
	});

	test("a framework someone installed by hand counts as installed, version unknown", async () => {
		const vm = tf2Vm({
			"tf/addons/metamod/bin/server.so": "x",
			"tf/addons/sourcemod/plugins/own.smx": "x",
		});
		const status = await sourceModStatus(depsOf(vm), "tf2", TF2);
		expect(status.framework?.installed).toBe(true);
		expect(status.framework?.updateAvailable).toBe(false);
		expect(status.framework?.packages.map((pkg) => pkg.version)).toEqual([
			null,
			null,
		]);
		expect(status.plugins.map((plugin) => plugin.name)).toEqual(["own.smx"]);
	});
});

describe("game admins", () => {
	const ADMIN = {
		flags: "",
		immunity: 99,
		name: "Me",
		role: "root" as const,
		steamId64: "76561197960287930",
	};

	test("saving replaces the managed admins and keeps every other line", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		vm.write(
			`${SM}/configs/admins_simple.ini`,
			'// my notes\n"STEAM_0:1:7" "bce"\n"STEAM_0:1:9" "@Full Admins"\n'
		);

		const before = await readAdmins(depsOf(vm), TF2);
		expect(before.admins.map((admin) => admin.steamId64)).toEqual([
			"76561197960265743",
		]);
		expect(before.unmanaged).toBe(1);
		expect(before.path).toBe(`${SM}/configs/admins_simple.ini`);

		const saved = await saveAdmins(depsOf(vm), TF2, [ADMIN]);
		expect(saved.reloaded).toBe(false);
		expect(vm.read(`${SM}/configs/admins_simple.ini`)).toBe(
			'// my notes\n"STEAM_0:1:9" "@Full Admins"\n\n"STEAM_0:0:11101"\t"99:z"\t// Me\n'
		);
		expect((await readAdmins(depsOf(vm), TF2)).admins).toEqual([ADMIN]);
	});

	test("a running server is told to read the admins again", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		vm.running = true;
		expect((await saveAdmins(depsOf(vm), TF2, [ADMIN])).reloaded).toBe(true);
		expect(vm.commands).toEqual(["sm_reloadadmins"]);
	});

	test("the same player twice, or bad custom flags, are refused and nothing is written", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		const stock = vm.read(`${SM}/configs/admins_simple.ini`);
		await expect(
			saveAdmins(depsOf(vm), TF2, [ADMIN, { ...ADMIN, name: "Again" }])
		).rejects.toMatchObject({ status: 400 });
		await expect(
			saveAdmins(depsOf(vm), TF2, [
				{ ...ADMIN, flags: 'z" "x', role: "custom" },
			])
		).rejects.toMatchObject({ status: 400 });
		expect(vm.read(`${SM}/configs/admins_simple.ini`)).toBe(stock);
	});

	test("admins need the framework", async () => {
		const vm = tf2Vm();
		await expect(readAdmins(depsOf(vm), TF2)).rejects.toMatchObject({
			code: "framework_missing",
		});
		await expect(saveAdmins(depsOf(vm), TF2, [ADMIN])).rejects.toMatchObject({
			code: "framework_missing",
		});
		expect(vm.paths()).toEqual(["tf/cfg/server.cfg"]);
	});

	test("a CS2 admins.json that is not valid JSON is never overwritten", async () => {
		const path = "game/csgo/addons/counterstrikesharp/configs/admins.json";
		const vm = new FakeVm({
			"game/csgo/addons/counterstrikesharp/api/x.dll": "x",
			"game/csgo/addons/metamod/bin/server.so": "x",
			[path]: "{ broken",
		});
		await expect(
			saveAdmins(depsOf(vm), targetOf("cs2"), [ADMIN])
		).rejects.toMatchObject({ code: "admins_unreadable", status: 409 });
		expect(vm.read(path)).toBe("{ broken");

		vm.write(path, '{"Old": {"groups": ["#css/admin"], "identity": "1"}}');
		const saved = await saveAdmins(depsOf(vm), targetOf("cs2"), [ADMIN]);
		expect(saved.unmanaged).toBe(1);
		expect(JSON.parse(vm.read(path) ?? "{}")).toEqual({
			Me: {
				flags: ["@css/root"],
				identity: "76561197960287930",
				immunity: 99,
			},
			Old: { groups: ["#css/admin"], identity: "1" },
		});
	});
});
