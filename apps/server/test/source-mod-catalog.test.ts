import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
	type CatalogFile,
	catalogFiles,
	type SourceCatalogEntry,
} from "@alchemy/shared/source-mod-catalog";
import { SOURCE_MOD_CATALOG } from "@alchemy/shared/source-mod-catalog-data";
import { parseSourceModState } from "@alchemy/shared/source-mods";

import {
	catalogInstallTimeoutMs,
	installCatalogPlugin,
	removeCatalogPlugin,
} from "../src/services/source-mod-catalog";
import {
	installFramework,
	type SourceModDeps,
	sourceModStatus,
	togglePlugin,
} from "../src/services/source-mods";
import type { FakeVm, Files } from "./helpers/fake-source-vm";
import {
	depsOf,
	noStaging,
	SM,
	TF2,
	targetOf,
	tf2Vm,
} from "./helpers/source-mod-fixtures";

/**
 * Installs from the pinned SourceMod catalog against an in-memory data
 * volume. The entries are the real ones (so their URLs are the pinned
 * release URLs the allowlist accepts), with the checksums swapped for those
 * of what the fake download sites serve.
 */

const STATE = "tf/addons/.alchemy-mods.json";

function real(id: string): SourceCatalogEntry {
	const entry = SOURCE_MOD_CATALOG.find((item) => item.id === id);
	if (!entry) {
		throw new Error(`${id} is not in the catalog`);
	}
	return entry;
}

function urlOf(id: string, name: string): string {
	const file = catalogFiles(real(id)).find((item) => item.name === name);
	if (!file) {
		throw new Error(`${id} has no ${name}`);
	}
	return file.url;
}

const sha256 = (text: string) =>
	createHash("sha256").update(text).digest("hex");

/** `entry` with the checksums of what `vm` serves at its URLs. */
function pinnedTo(vm: FakeVm, entry: SourceCatalogEntry): SourceCatalogEntry {
	const digest = (file: CatalogFile) => sha256(vm.served(file.url) ?? "");
	const [first] = catalogFiles(entry);
	if (entry.download.kind === "archive" && first) {
		return {
			...entry,
			download: {
				archive: { ...entry.download.archive, sha256: digest(first) },
				kind: "archive",
			},
		};
	}
	const files = catalogFiles(entry);
	return {
		...entry,
		download: {
			files: files.map((file) => ({
				dir: file.dir ?? "plugins",
				name: file.name,
				sha256: digest(file),
				size: file.size,
			})),
			kind: "files",
		},
	};
}

const SOAP_ARCHIVE: Files = {
	"addons/sourcemod/configs/soap/cp_process_final.cfg": "stock spawns",
	"addons/sourcemod/plugins/soap_tf2dm.smx": "soap 4.5.0",
	"addons/sourcemod/plugins/soap_tournament.smx": "soap 4.5.0",
	"cfg/sourcemod/soap_live.cfg": "stock live",
	"cfg/sourcemod/soap_notlive.cfg": "stock notlive",
};

/** A TF2 server whose download sites serve SOAP, MvM and what MvM needs. */
function catalogVm(files: Files = {}): FakeVm {
	const vm = tf2Vm(files);
	vm.archives.set(urlOf("soap-tf2dm", "soap.zip"), SOAP_ARCHIVE);
	vm.archives.set(urlOf("sourcescramble", "package.tar.gz"), {
		"addons/sourcemod/extensions/sourcescramble.ext.so": "scramble",
		"addons/sourcemod/gamedata/sourcescramble.games.txt": "scramble",
	});
	vm.downloads.set(urlOf("tf2attributes", "tf2attributes.smx"), "attributes");
	vm.downloads.set(urlOf("tf2attributes", "tf2.attributes.txt"), "offsets");
	vm.archives.set(urlOf("mannvsmann", "MannVsMann.zip"), {
		"addons/sourcemod/configs/mannvsmann/upgrades.cfg": "stock upgrades",
		// Bundled copy of the gamedata TF2Attributes also installs.
		"addons/sourcemod/gamedata/tf2.attributes.txt": "offsets",
		"addons/sourcemod/plugins/mannvsmann.smx": "mvm",
	});
	return vm;
}

function catalogDeps(vm: FakeVm): SourceModDeps {
	const ids = ["soap-tf2dm", "sourcescramble", "tf2attributes", "mannvsmann"];
	return {
		...depsOf(vm),
		catalog: ids.map((id) => pinnedTo(vm, real(id))),
	};
}

/** With SourceMod installed, which ships a gamedata folder. */
async function readyVm(files: Files = {}): Promise<FakeVm> {
	const vm = catalogVm(files);
	await installFramework(depsOf(vm), TF2);
	vm.write(`${SM}/gamedata/sdktools.games.txt`, "stock");
	return vm;
}

const stateOf = (vm: FakeVm) => parseSourceModState(vm.read(STATE) ?? null);

describe("installing", () => {
	test("needs the framework first", async () => {
		const vm = catalogVm();
		await expect(
			installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "soap-tf2dm")
		).rejects.toMatchObject({ code: "framework_missing", status: 409 });
		expect(vm.pulled()).toEqual([]);
	});

	test("only offers entries of the server's own game", async () => {
		const vm = catalogVm();
		const l4d2 = targetOf("l4d2");
		await expect(
			installCatalogPlugin(catalogDeps(vm), "l4d2", l4d2, "soap-tf2dm")
		).rejects.toMatchObject({ status: 404 });
		await expect(
			installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "not-in-the-catalog")
		).rejects.toMatchObject({ status: 404 });
		expect(vm.calls).toEqual([]);
	});

	test("puts the pinned release in place, checks it, and records it", async () => {
		const vm = await readyVm();
		const result = await installCatalogPlugin(
			catalogDeps(vm),
			"tf2",
			TF2,
			"soap-tf2dm"
		);

		expect(result).toMatchObject({
			alsoInstalled: [],
			catalogId: "soap-tf2dm",
			kept: [],
			name: "SOAP Deathmatch",
			restartRequired: true,
			version: "4.5.0",
		});
		expect(vm.pulled().at(-1)).toBe(urlOf("soap-tf2dm", "soap.zip"));
		expect(vm.calls.some((call) => call.method === "fs.readChunk")).toBe(true);
		expect(vm.read(`${SM}/plugins/soap_tf2dm.smx`)).toBe("soap 4.5.0");
		expect(vm.read("tf/cfg/sourcemod/soap_live.cfg")).toBe("stock live");
		const state = stateOf(vm);
		expect(state.plugins["soap-tf2dm"]?.version).toBe("4.5.0");
		expect(state.plugins["soap-tf2dm"]?.files).toContain(
			`${SM}/plugins/soap_tf2dm.smx`
		);
		// The framework's own record is still there.
		expect(state.packages.sourcemod?.version).toBe("1.12.0.7264");
		expect(noStaging(vm)).toBe(true);
	});

	test("an update keeps the settings the customer changed", async () => {
		const vm = await readyVm();
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "soap-tf2dm");
		vm.write(`${SM}/configs/soap/cp_process_final.cfg`, "my spawns");
		vm.write(`${SM}/plugins/soap_tf2dm.smx`, "old build");

		const result = await installCatalogPlugin(
			catalogDeps(vm),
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

	test("single released files land in the plugins and gamedata folders only", async () => {
		const vm = await readyVm();
		const before = new Set(vm.paths());

		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "tf2attributes");

		const added = vm.paths().filter((path) => !before.has(path));
		expect(added.filter((path) => path !== STATE).sort()).toEqual([
			`${SM}/gamedata/tf2.attributes.txt`,
			`${SM}/plugins/tf2attributes.smx`,
		]);
		expect(vm.read(`${SM}/plugins/tf2attributes.smx`)).toBe("attributes");
		expect(stateOf(vm).plugins.tf2attributes?.version).toBe("1.7.5.1");
		expect(noStaging(vm)).toBe(true);
	});

	test("a file name that would leave its folder is refused before any download", async () => {
		const vm = await readyVm();
		const pulls = vm.pulled().length;
		const entry = real("tf2attributes");
		const crafted: SourceCatalogEntry = {
			...entry,
			download: {
				files: [
					{
						dir: "plugins",
						name: "../../../../evil.smx",
						sha256: "0",
						size: 1,
					},
				],
				kind: "files",
			},
		};

		await expect(
			installCatalogPlugin(
				{ ...depsOf(vm), catalog: [crafted] },
				"tf2",
				TF2,
				"tf2attributes"
			)
		).rejects.toMatchObject({ code: "download_mismatch", status: 502 });
		expect(vm.pulled().length).toBe(pulls);
		expect(vm.paths().some((path) => path.includes("evil"))).toBe(false);
		expect(noStaging(vm)).toBe(true);
	});

	test("a download that is not the published file installs nothing", async () => {
		const vm = await readyVm();
		const deps = catalogDeps(vm);
		vm.downloads.set(urlOf("tf2attributes", "tf2.attributes.txt"), "changed");
		const before = vm.paths();

		await expect(
			installCatalogPlugin(deps, "tf2", TF2, "tf2attributes")
		).rejects.toMatchObject({ code: "download_mismatch", status: 502 });

		expect(vm.paths()).toEqual(before);
		expect(stateOf(vm).plugins.tf2attributes).toBeUndefined();
	});

	test("what an entry needs is installed first", async () => {
		const vm = await readyVm();
		const result = await installCatalogPlugin(
			catalogDeps(vm),
			"tf2",
			TF2,
			"mannvsmann"
		);

		expect(result.alsoInstalled).toEqual(["TF2Attributes", "Source Scramble"]);
		expect(vm.read(`${SM}/plugins/mannvsmann.smx`)).toBe("mvm");
		expect(vm.read(`${SM}/plugins/tf2attributes.smx`)).toBe("attributes");
		expect(vm.read(`${SM}/extensions/sourcescramble.ext.so`)).toBe("scramble");
		expect(Object.keys(stateOf(vm).plugins).sort()).toEqual([
			"mannvsmann",
			"sourcescramble",
			"tf2attributes",
		]);

		// Installed already, so an update only downloads MvM itself.
		const pulls = vm.pulled().length;
		const again = await installCatalogPlugin(
			catalogDeps(vm),
			"tf2",
			TF2,
			"mannvsmann"
		);
		expect(again.alsoInstalled).toEqual([]);
		expect(vm.pulled().slice(pulls)).toEqual([
			urlOf("mannvsmann", "MannVsMann.zip"),
		]);
	});

	test("the request may take as long as every download and check", () => {
		const one = catalogInstallTimeoutMs({}, "tf2", TF2, "tf2attributes");
		const all = catalogInstallTimeoutMs({}, "tf2", TF2, "mannvsmann");
		expect(one).toBeGreaterThan(0);
		expect(all).toBeGreaterThan(one);
	});
});

describe("removing", () => {
	test("deletes its plugins, also a switched-off one, and keeps settings", async () => {
		const vm = await readyVm();
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "soap-tf2dm");
		await togglePlugin(depsOf(vm), TF2, {
			disabled: true,
			name: "soap_tournament.smx",
		});

		const result = await removeCatalogPlugin(
			catalogDeps(vm),
			TF2,
			"soap-tf2dm"
		);

		expect(result.name).toBe("SOAP Deathmatch");
		expect(vm.has(`${SM}/plugins/soap_tf2dm.smx`)).toBe(false);
		expect(vm.has(`${SM}/plugins/disabled/soap_tournament.smx`)).toBe(false);
		expect(vm.read(`${SM}/configs/soap/cp_process_final.cfg`)).toBe(
			"stock spawns"
		);
		expect(vm.read("tf/cfg/sourcemod/soap_live.cfg")).toBe("stock live");
		// Stock plugins are untouched.
		expect(vm.read(`${SM}/plugins/basebans.smx`)).toBe("7264");
		expect(stateOf(vm).plugins).toEqual({});
		await expect(
			removeCatalogPlugin(catalogDeps(vm), TF2, "soap-tf2dm")
		).rejects.toMatchObject({ status: 404 });
	});

	test("is refused while an installed entry needs it, and keeps shared files", async () => {
		const vm = await readyVm();
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "mannvsmann");

		await expect(
			removeCatalogPlugin(catalogDeps(vm), TF2, "tf2attributes")
		).rejects.toMatchObject({ code: "required_by", status: 409 });
		expect(vm.read(`${SM}/plugins/tf2attributes.smx`)).toBe("attributes");

		await removeCatalogPlugin(catalogDeps(vm), TF2, "mannvsmann");
		expect(vm.has(`${SM}/plugins/mannvsmann.smx`)).toBe(false);
		// TF2Attributes put the same gamedata file there and is still installed.
		expect(vm.read(`${SM}/gamedata/tf2.attributes.txt`)).toBe("offsets");

		await removeCatalogPlugin(catalogDeps(vm), TF2, "tf2attributes");
		expect(vm.has(`${SM}/plugins/tf2attributes.smx`)).toBe(false);
		expect(vm.has(`${SM}/gamedata/tf2.attributes.txt`)).toBe(false);
		expect(vm.read(`${SM}/extensions/sourcescramble.ext.so`)).toBe("scramble");
	});

	test("a folder one install created is kept while another install has files in it", async () => {
		const vm = catalogVm();
		await installFramework(depsOf(vm), TF2);
		// No gamedata folder yet: TF2Attributes creates it and records the folder.
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "tf2attributes");
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "sourcescramble");

		await removeCatalogPlugin(catalogDeps(vm), TF2, "tf2attributes");

		expect(vm.has(`${SM}/plugins/tf2attributes.smx`)).toBe(false);
		expect(vm.read(`${SM}/gamedata/sourcescramble.games.txt`)).toBe("scramble");
	});

	test("a record someone edited cannot make a removal delete other files", async () => {
		const vm = await readyVm({
			"outside.txt": "keep",
			"tf/maps/custom.bsp": "map",
		});
		vm.write(
			STATE,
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
		const before = vm.paths().filter((path) => path !== STATE);

		await removeCatalogPlugin(catalogDeps(vm), TF2, "evil");

		expect(vm.paths().filter((path) => path !== STATE)).toEqual(before);
	});
});

describe("status", () => {
	test("lists the game's entries with version, size, needs and what is installed", async () => {
		const vm = await readyVm();
		await installCatalogPlugin(catalogDeps(vm), "tf2", TF2, "soap-tf2dm");

		const status = await sourceModStatus(depsOf(vm), "tf2", TF2);
		expect(status.catalog.map((item) => item.id)).toEqual(
			SOURCE_MOD_CATALOG.map((entry) => entry.id)
		);
		const soap = status.catalog.find((item) => item.id === "soap-tf2dm");
		expect(soap).toMatchObject({ installedVersion: "4.5.0", version: "4.5.0" });
		const mvm = status.catalog.find((item) => item.id === "mannvsmann");
		expect(mvm).toMatchObject({
			installedVersion: null,
			requires: ["tf2attributes", "sourcescramble"],
		});
		expect(mvm?.sizeBytes).toBeGreaterThan(0);

		const l4d2 = await sourceModStatus(
			depsOf(catalogVm()),
			"l4d2",
			targetOf("l4d2")
		);
		expect(l4d2.catalog.map((item) => item.id)).toEqual([
			"sm-ripext",
			"steamworks",
			"sourcescramble",
		]);
	});
});
