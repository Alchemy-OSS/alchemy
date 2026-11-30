import { describe, expect, test } from "bun:test";

import type { FileEntry } from "@alchemy/shared/protocol";
import {
	METAMOD_GAMEINFO_LINE,
	METAMOD_HOOK_START,
	parseSourceModState,
	type SourceModTarget,
	sourceModTargetFor,
} from "@alchemy/shared/source-mods";

import {
	installCatalogPlugin,
	installFramework,
	readAdmins,
	refreshPlugins,
	removeCatalogPlugin,
	removeFramework,
	removePlugin,
	type SourceModDeps,
	SourceModUpstream,
	saveAdmins,
	sourceModStatus,
	togglePlugin,
} from "../src/services/source-mods";
import type { TunnelHub } from "../src/tunnel/hub";
import { RpcError } from "../src/tunnel/rpc";

/**
 * SourceMod / CounterStrikeSharp installs against an in-memory data volume
 * that answers the agent's file RPCs the way apps/agent/src/fs.ts does
 * (rename refuses an existing destination, delete refuses a missing path,
 * extract merges into the destination). No network, no database.
 */

type Files = Record<string, string>;

class FakeVm {
	/** URL -> archive members (path inside the archive -> content). */
	readonly archives = new Map<string, Files>();
	readonly calls: { method: string; params: Record<string, unknown> }[] = [];
	readonly commands: string[] = [];
	private readonly dirs = new Set<string>([""]);
	private readonly files = new Map<string, string>();
	running = false;

	constructor(files: Files = {}) {
		for (const [path, content] of Object.entries(files)) {
			this.write(path, content);
		}
	}

	get hub(): Pick<TunnelHub, "call"> {
		const call = (_serverId: string, method: string, params: unknown) => {
			const args = params as Record<string, unknown>;
			this.calls.push({ method, params: args });
			try {
				return Promise.resolve(this.run(method, args));
			} catch (error) {
				return Promise.reject(error);
			}
		};
		return { call } as unknown as Pick<TunnelHub, "call">;
	}

	/** Every file path on the volume, sorted. */
	paths(): string[] {
		return [...this.files.keys()].sort();
	}

	read(path: string): string | undefined {
		return this.files.get(path);
	}

	has(path: string): boolean {
		return this.files.has(path) || this.dirs.has(path);
	}

	write(path: string, content: string): void {
		const parts = path.split("/");
		for (let depth = 1; depth < parts.length; depth += 1) {
			this.dirs.add(parts.slice(0, depth).join("/"));
		}
		this.files.set(path, content);
	}

	/** What a customer does through the Files tab. */
	move(from: string, to: string): void {
		this.run("fs.rename", { from, to });
	}

	pulled(): string[] {
		return this.calls
			.filter((call) => call.method === "fs.pull")
			.map((call) => String(call.params.url));
	}

	private entry(path: string): FileEntry {
		const isDir = this.dirs.has(path);
		return {
			editable: !isDir,
			mode: isDir ? "755" : "644",
			modifiedAt: 1,
			name: path.split("/").at(-1) ?? "",
			path,
			size: isDir ? 0 : (this.files.get(path) ?? "").length,
			type: isDir ? "directory" : "file",
		};
	}

	private under(path: string): string[] {
		const prefix = path === "" ? "" : `${path}/`;
		return [...this.dirs, ...this.files.keys()].filter(
			(candidate) => candidate !== "" && candidate.startsWith(prefix)
		);
	}

	private missing(path: string): never {
		throw new RpcError("not_found", `No such file or directory: ${path}`);
	}

	private remove(path: string): void {
		for (const child of [path, ...this.under(path)]) {
			this.dirs.delete(child);
			this.files.delete(child);
		}
	}

	private run(method: string, params: Record<string, unknown>): unknown {
		const path = String(params.path ?? "");
		switch (method) {
			case "fs.list": {
				if (!this.dirs.has(path)) {
					this.missing(path);
				}
				const depth = path === "" ? 1 : path.split("/").length + 1;
				return {
					entries: this.under(path)
						.filter((child) => child.split("/").length === depth)
						.map((child) => this.entry(child)),
				};
			}
			case "fs.stat":
				return this.has(path) ? this.entry(path) : this.missing(path);
			case "fs.readText": {
				const content = this.files.get(path);
				return content === undefined
					? this.missing(path)
					: { content, size: content.length };
			}
			case "fs.writeText":
				this.write(path, String(params.content));
				return { ok: true };
			case "fs.chmod":
				return this.has(path) ? { ok: true } : this.missing(path);
			case "fs.rename": {
				const from = String(params.from);
				const to = String(params.to);
				if (!this.has(from)) {
					this.missing(from);
				}
				if (this.has(to)) {
					throw new RpcError("already_exists", "Destination already exists");
				}
				const moved = [from, ...this.under(from)].map((child) => ({
					content: this.files.get(child),
					to: `${to}${child.slice(from.length)}`,
				}));
				this.remove(from);
				for (const item of moved) {
					if (item.content === undefined) {
						this.write(`${item.to}/.keep`, "");
						this.files.delete(`${item.to}/.keep`);
					} else {
						this.write(item.to, item.content);
					}
				}
				return { ok: true };
			}
			case "fs.delete": {
				const paths = params.paths as string[];
				for (const target of paths) {
					if (!this.has(target)) {
						this.missing(target);
					}
				}
				for (const target of paths) {
					this.remove(target);
				}
				return { ok: true };
			}
			case "fs.pull": {
				const url = String(params.url);
				if (!this.archives.has(url)) {
					throw new RpcError("internal", `Download failed: ${url}`);
				}
				this.write(path, url);
				return { ok: true };
			}
			case "fs.extract": {
				const members = this.archives.get(this.files.get(path) ?? "");
				if (!members) {
					throw new RpcError("invalid_params", "Not a readable archive");
				}
				const destination = String(params.destination);
				for (const [member, content] of Object.entries(members)) {
					this.write(`${destination}/${member}`, content);
				}
				return { ok: true };
			}
			case "console.command":
				if (!this.running) {
					throw new RpcError("not_running", "The game is not running");
				}
				this.commands.push(String(params.command));
				return { ok: true };
			default:
				throw new RpcError("unsupported", `Unexpected RPC ${method}`);
		}
	}
}

const SM_BASE = "https://sm.alliedmods.net/smdrop/1.12";
const MMS_BASE = "https://mms.alliedmods.net/mmsdrop/1.12";
const MMS2_BASE = "https://mms.alliedmods.net/mmsdrop/2.0";
const SM_FILE = "sourcemod-1.12.0-git7264-linux.tar.gz";
const SM_NEXT_FILE = "sourcemod-1.12.0-git7300-linux.tar.gz";
const MMS_FILE = "mmsource-1.12.0-git1231-linux.tar.gz";
const MMS2_FILE = "mmsource-2.0.0-git1494-linux.tar.gz";

function sourcemodArchive(build: string): Files {
	return {
		"addons/metamod/sourcemod.vdf": build,
		"addons/sourcemod/bin/sourcemod.logic.so": build,
		"addons/sourcemod/configs/admins_simple.ini": "// stock admins",
		"addons/sourcemod/configs/core.cfg": `core ${build}`,
		"addons/sourcemod/extensions/sdktools.ext.so": build,
		"addons/sourcemod/plugins/basebans.smx": build,
		"addons/sourcemod/plugins/disabled/mapchooser.smx": build,
		"addons/sourcemod/plugins/funvotes.smx": build,
		"addons/sourcemod/translations/common.phrases.txt": build,
		"addons/sourcemod/translations/de/common.phrases.txt": build,
		"cfg/sourcemod/sourcemod.cfg": `cfg ${build}`,
	};
}

const METAMOD_ARCHIVE: Files = {
	"addons/metamod_x64.vdf": "vdf64",
	"addons/metamod.vdf": "vdf",
	"addons/metamod/bin/server.so": "mm",
	"addons/metamod/metaplugins.ini": "; stock",
};

const CSS_ASSET = "counterstrikesharp-with-runtime-linux-1.0.381.zip";
const CSS_URL = `https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v1.0.381/${CSS_ASSET}`;
const CSS_ARCHIVE: Files = {
	"addons/counterstrikesharp/api/CounterStrikeSharp.API.dll": "api",
	"addons/counterstrikesharp/configs/admins.example.json": "{}",
	"addons/counterstrikesharp/dotnet/dotnet": "runtime",
	"addons/counterstrikesharp/plugins/README.txt": "readme",
	"addons/metamod/counterstrikesharp.vdf": "vdf",
};

const SOAP_URL =
	"https://github.com/sapphonie/SOAP-TF2DM/releases/download/v4.5.0/soap.zip";
const SOAP_ARCHIVE: Files = {
	"addons/sourcemod/configs/soap/cp_process_final.cfg": "stock spawns",
	"addons/sourcemod/plugins/soap_tf2dm.smx": "soap 4.5.0",
	"addons/sourcemod/plugins/soap_tournament.smx": "soap 4.5.0",
	"cfg/sourcemod/soap_live.cfg": "stock live",
	"cfg/sourcemod/soap_notlive.cfg": "stock notlive",
};

interface Upstream {
	/** Text of each `*-latest-linux` file, by folder. Missing = the site is down. */
	latest: Record<string, string>;
	/** GitHub `releases/latest` answers, by `owner/name`. */
	releases: Record<string, { assets: { name: string }[]; tag_name: string }>;
}

function upstreamOf(config: Upstream): SourceModUpstream {
	const fake = (input: string | URL | Request) => {
		const url = String(input);
		for (const [base, name] of Object.entries(config.latest)) {
			if (url.startsWith(`${base}/`) && url.endsWith("-latest-linux")) {
				return Promise.resolve(new Response(name));
			}
		}
		for (const [repo, release] of Object.entries(config.releases)) {
			if (url === `https://api.github.com/repos/${repo}/releases/latest`) {
				return Promise.resolve(Response.json(release));
			}
		}
		return Promise.resolve(new Response("down", { status: 503 }));
	};
	return new SourceModUpstream({
		fetch: fake as unknown as typeof fetch,
		userAgent: "test",
	});
}

const TF2_UPSTREAM: Upstream = {
	latest: { [MMS_BASE]: MMS_FILE, [SM_BASE]: SM_FILE },
	releases: {
		"sapphonie/SOAP-TF2DM": {
			assets: [{ name: "soap.zip" }],
			tag_name: "v4.5.0",
		},
	},
};

function tf2Vm(files: Files = {}): FakeVm {
	const vm = new FakeVm({ "tf/cfg/server.cfg": "hostname mine", ...files });
	vm.archives.set(`${SM_BASE}/${SM_FILE}`, sourcemodArchive("7264"));
	vm.archives.set(`${SM_BASE}/${SM_NEXT_FILE}`, {
		...sourcemodArchive("7300"),
		"addons/sourcemod/configs/new-in-7300.cfg": "new",
	});
	vm.archives.set(`${MMS_BASE}/${MMS_FILE}`, METAMOD_ARCHIVE);
	vm.archives.set(SOAP_URL, SOAP_ARCHIVE);
	return vm;
}

function targetOf(gameId: "cs2" | "l4d2" | "tf2"): SourceModTarget {
	const target = sourceModTargetFor(gameId);
	if (!target) {
		throw new Error(`${gameId} has no target`);
	}
	return target;
}

function depsOf(vm: FakeVm, upstream: Upstream = TF2_UPSTREAM): SourceModDeps {
	return {
		hub: vm.hub,
		now: () => 1000,
		serverId: "server-1",
		upstream: upstreamOf(upstream),
	};
}

const TF2 = targetOf("tf2");
const SM = "tf/addons/sourcemod";
const noStaging = (vm: FakeVm) =>
	vm.paths().every((path) => !path.startsWith(".alchemy-mods-"));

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

describe("catalog", () => {
	test("needs the framework first", async () => {
		const vm = tf2Vm();
		await expect(
			installCatalogPlugin(depsOf(vm), "tf2", TF2, "soap-tf2dm")
		).rejects.toMatchObject({ code: "framework_missing", status: 409 });
		expect(vm.pulled()).toEqual([]);
	});

	test("only offers entries of the server's own game", async () => {
		const vm = tf2Vm();
		await expect(
			installCatalogPlugin(depsOf(vm), "l4d2", targetOf("l4d2"), "soap-tf2dm")
		).rejects.toMatchObject({ status: 404 });
		await expect(
			installCatalogPlugin(depsOf(vm), "tf2", TF2, "not-in-the-catalog")
		).rejects.toMatchObject({ status: 404 });
		expect(vm.calls).toEqual([]);
	});

	test("installs the newest release and records what it put in place", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		const result = await installCatalogPlugin(
			depsOf(vm),
			"tf2",
			TF2,
			"soap-tf2dm"
		);

		expect(result).toMatchObject({
			catalogId: "soap-tf2dm",
			kept: [],
			name: "SOAP Deathmatch",
			restartRequired: true,
			version: "4.5.0",
		});
		expect(vm.pulled().at(-1)).toBe(SOAP_URL);
		expect(vm.read(`${SM}/plugins/soap_tf2dm.smx`)).toBe("soap 4.5.0");
		expect(vm.read("tf/cfg/sourcemod/soap_live.cfg")).toBe("stock live");
		const state = parseSourceModState(
			vm.read("tf/addons/.alchemy-mods.json") ?? null
		);
		expect(state.plugins["soap-tf2dm"]?.version).toBe("4.5.0");
		expect(state.plugins["soap-tf2dm"]?.files).toContain(
			`${SM}/plugins/soap_tf2dm.smx`
		);
		// The framework's own record is still there.
		expect(state.packages.sourcemod?.version).toBe("1.12.0.7264");
		expect(noStaging(vm)).toBe(true);
	});

	test("an update keeps the settings the customer changed", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		await installCatalogPlugin(depsOf(vm), "tf2", TF2, "soap-tf2dm");
		vm.write(`${SM}/configs/soap/cp_process_final.cfg`, "my spawns");
		vm.write(`${SM}/plugins/soap_tf2dm.smx`, "old build");

		const result = await installCatalogPlugin(
			depsOf(vm),
			"tf2",
			TF2,
			"soap-tf2dm"
		);

		expect(vm.read(`${SM}/configs/soap/cp_process_final.cfg`)).toBe(
			"my spawns"
		);
		expect(vm.read(`${SM}/plugins/soap_tf2dm.smx`)).toBe("soap 4.5.0");
		expect(result.kept).toContain(`${SM}/configs/soap/cp_process_final.cfg`);
	});

	test("removing it deletes its plugins, also a switched-off one, and keeps settings", async () => {
		const vm = tf2Vm();
		await installFramework(depsOf(vm), TF2);
		await installCatalogPlugin(depsOf(vm), "tf2", TF2, "soap-tf2dm");
		await togglePlugin(depsOf(vm), TF2, {
			disabled: true,
			name: "soap_tournament.smx",
		});

		await removeCatalogPlugin(depsOf(vm), TF2, "soap-tf2dm");

		expect(vm.has(`${SM}/plugins/soap_tf2dm.smx`)).toBe(false);
		expect(vm.has(`${SM}/plugins/disabled/soap_tournament.smx`)).toBe(false);
		expect(vm.read(`${SM}/configs/soap/cp_process_final.cfg`)).toBe(
			"stock spawns"
		);
		expect(vm.read("tf/cfg/sourcemod/soap_live.cfg")).toBe("stock live");
		// Stock plugins are untouched.
		expect(vm.read(`${SM}/plugins/basebans.smx`)).toBe("7264");
		const state = parseSourceModState(
			vm.read("tf/addons/.alchemy-mods.json") ?? null
		);
		expect(state.plugins).toEqual({});
		await expect(
			removeCatalogPlugin(depsOf(vm), TF2, "soap-tf2dm")
		).rejects.toMatchObject({ status: 404 });
	});

	test("a record someone edited cannot make a removal delete other files", async () => {
		const vm = tf2Vm({ "outside.txt": "keep", "tf/maps/custom.bsp": "map" });
		await installFramework(depsOf(vm), TF2);
		vm.write(
			"tf/addons/.alchemy-mods.json",
			JSON.stringify({
				packages: {},
				plugins: {
					evil: {
						files: [
							"tf/cfg/server.cfg",
							"tf/addons/sourcemod/configs/admins_simple.ini",
							"tf/addons/sourcemod",
							"tf/addons/sourcemod/plugins/",
							"tf/addons/sourcemod/plugins/../../../../outside.txt",
							"/outside.txt",
							"outside.txt",
							"tf",
							"",
						],
						installedAt: 1,
						version: "1",
					},
				},
				v: 1,
			})
		);
		const before = vm.paths().filter((path) => !path.endsWith(".json"));

		await removeCatalogPlugin(depsOf(vm), TF2, "evil");

		expect(vm.paths().filter((path) => !path.endsWith(".json"))).toEqual(
			before
		);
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
