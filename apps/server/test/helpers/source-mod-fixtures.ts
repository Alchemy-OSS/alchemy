import {
	type SourceModTarget,
	sourceModTargetFor,
} from "@alchemy/shared/source-mods";

import {
	type SourceModDeps,
	SourceModUpstream,
} from "../../src/services/source-mods";
import { FakeVm, type Files } from "./fake-source-vm";

/**
 * A TF2 server with the SourceMod and Metamod builds the fake download
 * sites offer, shared by the SourceMod framework and catalog tests.
 */

export const SM_BASE = "https://sm.alliedmods.net/smdrop/1.12";
export const MMS_BASE = "https://mms.alliedmods.net/mmsdrop/1.12";
export const SM_FILE = "sourcemod-1.12.0-git7264-linux.tar.gz";
export const SM_NEXT_FILE = "sourcemod-1.12.0-git7300-linux.tar.gz";
export const MMS_FILE = "mmsource-1.12.0-git1231-linux.tar.gz";

export function sourcemodArchive(build: string): Files {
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

export const METAMOD_ARCHIVE: Files = {
	"addons/metamod_x64.vdf": "vdf64",
	"addons/metamod.vdf": "vdf",
	"addons/metamod/bin/server.so": "mm",
	"addons/metamod/metaplugins.ini": "; stock",
};

export interface Upstream {
	/** Text of each `*-latest-linux` file, by folder. Missing = the site is down. */
	latest: Record<string, string>;
	/** GitHub `releases/latest` answers, by `owner/name`. */
	releases: Record<string, { assets: { name: string }[]; tag_name: string }>;
}

export function upstreamOf(config: Upstream): SourceModUpstream {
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

export const TF2_UPSTREAM: Upstream = {
	latest: { [MMS_BASE]: MMS_FILE, [SM_BASE]: SM_FILE },
	releases: {},
};

export function tf2Vm(files: Files = {}): FakeVm {
	const vm = new FakeVm({ "tf/cfg/server.cfg": "hostname mine", ...files });
	vm.archives.set(`${SM_BASE}/${SM_FILE}`, sourcemodArchive("7264"));
	vm.archives.set(`${SM_BASE}/${SM_NEXT_FILE}`, {
		...sourcemodArchive("7300"),
		"addons/sourcemod/configs/new-in-7300.cfg": "new",
	});
	vm.archives.set(`${MMS_BASE}/${MMS_FILE}`, METAMOD_ARCHIVE);
	return vm;
}

export function targetOf(gameId: "cs2" | "l4d2" | "tf2"): SourceModTarget {
	const target = sourceModTargetFor(gameId);
	if (!target) {
		throw new Error(`${gameId} has no target`);
	}
	return target;
}

export function depsOf(
	vm: FakeVm,
	upstream: Upstream = TF2_UPSTREAM
): SourceModDeps {
	return {
		hub: vm.hub,
		now: () => 1000,
		serverId: "server-1",
		upstream: upstreamOf(upstream),
	};
}

export const TF2 = targetOf("tf2");
export const SM = "tf/addons/sourcemod";
export const noStaging = (vm: FakeVm) =>
	vm.paths().every((path) => !path.startsWith(".alchemy-mods-"));
