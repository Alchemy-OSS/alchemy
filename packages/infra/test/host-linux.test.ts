import { describe, expect, test } from "bun:test";
import {
	chmodSync,
	chownSync,
	existsSync,
	mkdirSync,
	readlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { hardenUnitDir } from "@alchemy/agent/service";
import { spawnSync } from "bun";

import { SHELL_HELPERS } from "../src/boot-shell";
import {
	RELEASE_READY_MARKER,
	releasesToPrune,
	switchCurrent,
} from "../src/platform-supervisor";
import { POSIX_HOST, permissionBits, tempDir } from "./stub-host";

/*
 * First-boot and launcher behaviour that needs the Linux file and shell
 * semantics of the VMs (gpg in bash, permission bits, ownership, an atomic
 * symlink swap). Skipped on Windows; see POSIX_HOST.
 */

const IS_ROOT = process.getuid?.() === 0;

describe.skipIf(!POSIX_HOST)("add_apt_key in bash (v3 H2)", () => {
	test("add_apt_key only trusts the pinned primary key", () => {
		const home = tempDir("alchemy-gpg-");
		chmodSync(home, 0o700);
		const env = { ...process.env, GNUPGHOME: home };
		const gen = spawnSync(
			[
				"gpg",
				"--batch",
				"--passphrase",
				"",
				"--quick-gen-key",
				"test@example.invalid",
				"ed25519",
				"sign",
				"never",
			],
			{ env, stderr: "pipe" }
		);
		expect(gen.exitCode).toBe(0);
		const key = join(home, "key.asc");
		const exported = spawnSync(["gpg", "--armor", "--export"], { env });
		writeFileSync(key, exported.stdout);
		const listing = spawnSync(
			["gpg", "--with-colons", "--fingerprint", "test@example.invalid"],
			{ env }
		).stdout.toString();
		const fingerprint =
			listing
				.split("\n")
				.find((line) => line.startsWith("fpr"))
				?.split(":")[9] ?? "";
		const run = (pinned: string) => {
			const keyring = join(home, `keyring-${pinned.slice(0, 4)}.gpg`);
			const script = `${SHELL_HELPERS}
curl() { local out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { out="$2"; shift; }; shift; done; cp ${JSON.stringify(key)} "$out"; }
function sleep { :; } # retry backoff is a no-op here (no real waiting)
add_apt_key https://example.invalid/key.asc ${pinned} ${JSON.stringify(keyring)}
`;
			const result = spawnSync(["bash", "-c", script], {
				env,
				stderr: "pipe",
				stdout: "pipe",
			});
			return { code: result.exitCode, keyring };
		};
		const good = run(fingerprint);
		expect(good.code).toBe(0);
		expect(existsSync(good.keyring)).toBe(true);
		const bad = run("0".repeat(40));
		expect(bad.code).toBe(1);
		expect(existsSync(bad.keyring)).toBe(false);
	});
});

describe.skipIf(!POSIX_HOST)(
	"platform supervisor releases on a host (v3 H12)",
	() => {
		test("current switches atomically; old releases are pruned", () => {
			const root = tempDir("alchemy-releases-");
			const releases = join(root, "releases");
			const names = ["r1", "r2", "r3", "r4", "r5"];
			for (const [index, name] of names.entries()) {
				const dir = join(releases, name);
				mkdirSync(dir, { recursive: true });
				writeFileSync(join(dir, RELEASE_READY_MARKER), `${name}\n`);
				const at = new Date(Date.now() - (names.length - index) * 60_000);
				utimesSync(dir, at, at);
			}
			mkdirSync(join(releases, ".staging-r6"));
			const current = join(root, "current");
			switchCurrent(join(releases, "r4"), current);
			switchCurrent(join(releases, "r5"), current);
			expect(readlinkSync(current)).toBe(join(releases, "r5"));
			expect(existsSync(`${current}.next`)).toBe(false);
			const pruned = releasesToPrune(releases, join(releases, "r1")).map(
				(path) => path.slice(releases.length + 1)
			);
			// Newest three stay; r1 is explicitly kept; staging leftovers go.
			expect(pruned.sort()).toEqual([".staging-r6", "r2"]);
			expect(releasesToPrune(join(root, "missing"), "x")).toEqual([]);
		});
	}
);

describe.skipIf(!POSIX_HOST)(
	"agent launcher unit dir on a host (v3 H3/H5)",
	() => {
		test("the unit dir and env file become root-only", () => {
			const dir = tempDir("alchemy-unit-");
			writeFileSync(join(dir, "env"), "AGENT_TOKEN=x\n");
			chmodSync(dir, 0o755);
			chmodSync(join(dir, "env"), 0o644);
			if (IS_ROOT) {
				hardenUnitDir(dir);
			} else {
				// Not root: the files are ours, so the ownership check refuses,
				// but only after the modes were tightened.
				expect(() => hardenUnitDir(dir)).toThrow("not root");
			}
			expect(permissionBits(dir)).toBe(0o700);
			expect(permissionBits(join(dir, "env"))).toBe(0o600);
		});

		// Ownership can only be changed (and asserted) as root.
		test.skipIf(!IS_ROOT)(
			"refuses to start when the env file is not owned by root",
			() => {
				const dir = tempDir("alchemy-unit-");
				writeFileSync(join(dir, "env"), "AGENT_TOKEN=x\n");
				chownSync(join(dir, "env"), 1000, 1000);
				expect(() => hardenUnitDir(dir)).toThrow("not root");
			}
		);
	}
);
