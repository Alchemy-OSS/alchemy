/**
 * v5 H2 golden snapshot: the bake user data, its input hash, the plan, the
 * builder type, the retention and the Hetzner run against a fake API (no
 * network, no real waits).
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { HetznerServerTypesResponse } from "@alchemy/shared/availability";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { spawnSync } from "bun";
import {
	BUN_INSTALLER_PATH,
	bunInstallerScript,
	dockerDaemonConfig,
} from "../src/cloud-init";
import { readGoldenBuildEnv, runGoldenBuild } from "../src/golden-build";
import {
	GOLDEN_DATE_LABEL,
	GOLDEN_HASH_LABEL,
	GOLDEN_LABEL,
	goldenBakeScript,
	goldenBuildPlan,
	goldenImages,
	goldenInputHash,
	goldenUserData,
	MAX_USER_DATA_BYTES,
	pickBuilderServerType,
	snapshotsToDelete,
} from "../src/golden-image";
import type { FetchLike } from "../src/hetzner-api";
import { BASH, bashSandbox } from "./bash-sandbox";

const NOW = new Date("2026-12-01T05:06:07Z");
const CURL_PIPE_SHELL = /curl[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const LABEL_VALUE = /^[a-z0-9]([a-z0-9._-]{0,61}[a-z0-9])?$/i;
const digest = (char: string) => `sha256:${char.repeat(64)}`;
const IMAGE_A = `itzg/minecraft-server@${digest("a")}`;
const IMAGE_B = `cm2network/tf2@${digest("b")}`;

describe("bake user data", () => {
	test("bakes every digest-pinned catalog image, once, sorted", () => {
		const catalog = OFFERED_GAME_LIST.map((game) => game.image);
		expect(goldenImages()).toEqual([...new Set(catalog)].sort());
		expect(
			goldenImages([IMAGE_B, "itzg/minecraft-server:latest", IMAGE_B])
		).toEqual([IMAGE_B]);
	});

	test("installs what first boot installs, with the same pinned checks", () => {
		const script = goldenBakeScript([IMAGE_A]);
		expect(script).not.toMatch(CURL_PIPE_SHELL);
		expect(script).toContain(
			"apt_install ca-certificates curl gnupg jq tar zip unzip xz-utils"
		);
		expect(script).toContain("apt_install iptables");
		expect(script).toContain(
			"add_apt_key https://download.docker.com/linux/ubuntu/gpg"
		);
		expect(script).toContain(JSON.stringify(dockerDaemonConfig(), null, 2));
		expect(script).toContain(
			`<<'BUNINSTALLER'\n${bunInstallerScript()}BUNINSTALLER`
		);
		expect(script).toContain(`retry ${BUN_INSTALLER_PATH}`);
		expect(script).toContain(`retry docker pull '${IMAGE_A}'`);
		// Per-VM settings stay in each VM's own first boot.
		expect(script).not.toContain("authorized_keys <<");
		expect(script).not.toContain("alchemy-egress.service");
		expect(script).not.toContain("60-alchemy.conf");
	});

	test("verifies everything before it powers off, and only then", () => {
		const script = goldenBakeScript([IMAGE_A, IMAGE_B]);
		const verify = script.indexOf("packages_missing ca-certificates");
		const finish = script.indexOf("systemd-run --unit=alchemy-bake-finish");
		expect(verify).toBeGreaterThan(script.lastIndexOf("retry docker pull"));
		expect(finish).toBeGreaterThan(verify);
		for (const check of [
			'[ "$(/usr/local/bin/bun --version 2>/dev/null || true)" = "1.4.5" ]',
			'process.versions.node.split(".")[0]) < 26',
			`'${IMAGE_A}' '${IMAGE_B}'`,
		]) {
			expect(script.indexOf(check)).toBeGreaterThan(verify);
		}
		for (const cleanup of [
			"cloud-init clean --logs",
			"/etc/ssh/ssh_host_*",
			"/root/.ssh/authorized_keys",
			"uninitialized",
			"poweroff",
		]) {
			expect(script.slice(finish)).toContain(cleanup);
		}
	});

	test("the script parses and a failed check never reaches the power-off", () => {
		const script = goldenBakeScript([IMAGE_A]);
		const box = bashSandbox();
		const file = join(box.dir, "bake.sh");
		writeFileSync(file, script);
		const parsed = spawnSync([BASH, "-n", file], { stderr: "pipe" });
		expect(parsed.stderr.toString()).toBe("");
		expect(parsed.exitCode).toBe(0);
		// iptables is "missing": the bake must stop before systemd-run.
		box.stub(
			"dpkg-query",
			`case "$*" in *iptables*) exit 1 ;; *) echo "install ok installed" ;; esac`
		);
		box.stub("systemd-run", `echo "systemd-run $*" >> "${box.calls}"`);
		const run = box.run(script.slice(script.indexOf("packages_missing()")));
		expect(run.exitCode).toBe(1);
		expect(run.stdout).toContain("packages not installed: iptables");
		expect(run.calls).toEqual([]);
	});

	test("Alchemy's Node bootstrap runs first, then the bake; under 32 KiB", () => {
		const userData = goldenUserData([IMAGE_A]);
		expect(userData.indexOf("command -v node")).toBeLessThan(
			userData.indexOf("alchemy-game-cloud golden image bake")
		);
		expect(Buffer.byteLength(userData)).toBeLessThan(MAX_USER_DATA_BYTES);
		expect(() =>
			goldenBuildPlan({
				images: Array.from(
					{ length: 400 },
					(_, index) => `game/${index}@${digest("c")}`
				),
				now: NOW,
			})
		).toThrow("at most 32768");
	});
});

describe("input hash", () => {
	test("deterministic, and it moves with every input", () => {
		const plan = goldenBuildPlan({ images: [IMAGE_A, IMAGE_B], now: NOW });
		expect(goldenBuildPlan({ images: [IMAGE_B, IMAGE_A], now: NOW }).hash).toBe(
			plan.hash
		);
		// The date, location and protected image are not inputs of the image.
		expect(
			goldenBuildPlan({
				images: [IMAGE_A, IMAGE_B],
				location: "hel1",
				now: new Date("2027-01-01T00:00:00Z"),
				protectImageId: "42",
			}).hash
		).toBe(plan.hash);
		expect(goldenBuildPlan({ images: [IMAGE_A], now: NOW }).hash).not.toBe(
			plan.hash
		);
		const userData = goldenUserData(goldenImages([IMAGE_A, IMAGE_B]));
		expect(goldenInputHash({ baseImage: "ubuntu-24.04", userData })).toBe(
			plan.hash
		);
		expect(goldenInputHash({ baseImage: "ubuntu-26.04", userData })).not.toBe(
			plan.hash
		);
		expect(plan.hash).toMatch(SHA256_HEX);
	});

	test("snapshot labels are valid Hetzner labels with the hash and UTC date", () => {
		const plan = goldenBuildPlan({ images: [IMAGE_A], now: NOW });
		expect(plan.snapshotLabels).toEqual({
			[GOLDEN_DATE_LABEL]: "2026-12-01",
			[GOLDEN_HASH_LABEL]: plan.hash.slice(0, 32),
			[GOLDEN_LABEL]: "game",
		});
		for (const value of Object.values(plan.snapshotLabels)) {
			expect(value).toMatch(LABEL_VALUE);
		}
	});
});

interface FakeServerType {
	readonly arch?: string;
	readonly disk?: number;
	/** Locations where it is in stock (default nbg1). */
	readonly inStock?: readonly string[];
	readonly name: string;
	/** Locations where it is sold out. */
	readonly soldOut?: readonly string[];
}

const serverTypes = (
	entries: readonly FakeServerType[]
): HetznerServerTypesResponse =>
	({
		server_types: entries.map((entry) => ({
			architecture: entry.arch ?? "x86",
			deprecation: null,
			disk: entry.disk,
			locations: [
				...(entry.inStock ?? ["nbg1"]).map((name) => ({
					available: true,
					name,
				})),
				...(entry.soldOut ?? []).map((name) => ({ available: false, name })),
			],
			name: entry.name,
		})),
	}) as unknown as HetznerServerTypesResponse;

describe("builder server type", () => {
	const candidates = ["cax11", "cpx12", "cpx22", "cx23", "cx33"];

	test("a game type with the smallest x86 disk, in stock here", () => {
		const response = serverTypes([
			{ disk: 80, name: "cx33" },
			{ disk: 40, name: "cx23" },
			{ disk: 40, name: "cpx22" },
			// Arm and unknown types never count.
			{ arch: "arm", disk: 10, name: "cax11" },
			{ disk: 5, name: "unknown1" },
			// Sold everywhere: no VM can need it, so its disk does not count.
			{ disk: 20, inStock: [], name: "cpx12", soldOut: ["nbg1"] },
		]);
		expect(pickBuilderServerType(response, "nbg1", NOW, candidates)).toBe(
			"cpx22"
		);
	});

	test("never a larger disk: the smallest type sold out here means no builder", () => {
		const response = serverTypes([
			{ disk: 40, name: "cx23" },
			{ disk: 20, inStock: ["hel1"], name: "cpx12", soldOut: ["nbg1"] },
		]);
		expect(pickBuilderServerType(response, "nbg1", NOW, candidates)).toBeNull();
		expect(pickBuilderServerType(response, "hel1", NOW, candidates)).toBe(
			"cpx12"
		);
		expect(
			pickBuilderServerType(serverTypes([{ name: "cx23" }]), "nbg1", NOW, [
				"cx23",
			])
		).toBeNull();
	});
});

describe("retention", () => {
	const snapshot = (id: number, created: string, role = "game") => ({
		created,
		id,
		labels: { [GOLDEN_LABEL]: role },
	});
	const snapshots = [
		snapshot(1, "2026-11-01T00:00:00Z"),
		snapshot(4, "2026-12-01T00:00:00Z"),
		snapshot(2, "2026-11-15T00:00:00Z"),
		snapshot(3, "2026-11-20T00:00:00Z"),
		snapshot(9, "2026-10-01T00:00:00Z", "builder"),
	];

	test("keeps the newest two and never the image in use", () => {
		expect(snapshotsToDelete(snapshots, 2).sort()).toEqual([1, 2]);
		expect(snapshotsToDelete(snapshots, 2, "1")).toEqual([2]);
		expect(snapshotsToDelete([], 2)).toEqual([]);
	});
});

interface FakeCall {
	readonly body?: string;
	readonly method: string;
	readonly path: string;
}

/** A fake Hetzner API: answers by `METHOD path`, records every call. */
const fakeHetzner = (options: {
	actionStatuses?: string[];
	images?: unknown[];
	serverStatuses: string[];
}) => {
	const calls: FakeCall[] = [];
	const serverStatuses = [...options.serverStatuses];
	const actionStatuses = [
		...(options.actionStatuses ?? ["running", "success"]),
	];
	const fetch: FetchLike = (input, init) => {
		const { pathname } = new URL(input);
		const method = init?.method ?? "GET";
		const path = pathname.replace("/v1", "");
		calls.push({ body: init?.body, method, path });
		const json = (body: unknown) => Promise.resolve(Response.json(body));
		const key = `${method} ${path}`;
		if (key === "GET /server_types") {
			return json(serverTypes([{ disk: 40, name: "cx23" }]));
		}
		if (key === "POST /ssh_keys") {
			return json({ ssh_key: { id: 11 } });
		}
		if (key === "POST /servers") {
			return json({
				action: { id: 1 },
				root_password: null,
				server: { id: 22 },
			});
		}
		if (key === "GET /servers/22") {
			return json({ server: { status: serverStatuses.shift() ?? "running" } });
		}
		if (key === "POST /servers/22/actions/create_image") {
			return json({ action: { id: 33 }, image: { id: 44 } });
		}
		if (key === "GET /actions/33") {
			const status = actionStatuses.shift() ?? "running";
			return json({
				action: {
					error: status === "error" ? { message: "disk full" } : null,
					status,
				},
			});
		}
		if (key === "GET /images") {
			return json({ images: options.images ?? [], meta: {} });
		}
		if (method === "DELETE") {
			return Promise.resolve(new Response(null, { status: 204 }));
		}
		return Promise.resolve(new Response("unexpected", { status: 500 }));
	};
	return { calls, fetch };
};

const runWith = (
	fake: ReturnType<typeof fakeHetzner>,
	clockStepMs = 10_000
) => {
	let now = NOW.getTime();
	const waits: number[] = [];
	const log: string[] = [];
	const plan = goldenBuildPlan({
		images: [IMAGE_A],
		now: NOW,
		protectImageId: "5",
	});
	const run = runGoldenBuild(plan, {
		hetzner: { fetch: fake.fetch, token: "secret-token" },
		log: (line) => log.push(line),
		now: () => new Date(now),
		randomSeedHex: () => "ab".repeat(32),
		sleep: (ms) => {
			waits.push(ms);
			now += clockStepMs;
			return Promise.resolve();
		},
		timings: { actionTimeoutMs: 60_000, bakeTimeoutMs: 60_000, pollMs: 10_000 },
	});
	return { log, plan, run, waits };
};

const paths = (calls: FakeCall[]) =>
	calls.map((call) => `${call.method} ${call.path}`);

describe("Hetzner run", () => {
	test("bakes, snapshots, cleans up and prunes old snapshots", async () => {
		const fake = fakeHetzner({
			images: [
				{
					created: "2026-12-01T06:00:00Z",
					id: 44,
					labels: { [GOLDEN_LABEL]: "game" },
				},
				{
					created: "2026-11-24T00:00:00Z",
					id: 6,
					labels: { [GOLDEN_LABEL]: "game" },
				},
				{
					created: "2026-11-17T00:00:00Z",
					id: 5,
					labels: { [GOLDEN_LABEL]: "game" },
				},
				{
					created: "2026-11-10T00:00:00Z",
					id: 4,
					labels: { [GOLDEN_LABEL]: "game" },
				},
			],
			// "off" before the bake ran must not count as done.
			serverStatuses: ["off", "initializing", "running", "off"],
		});
		const { log, plan, run, waits } = runWith(fake);
		expect(await run).toEqual({
			deletedImageIds: [4],
			imageId: 44,
			serverType: "cx23",
		});
		expect(paths(fake.calls)).toEqual([
			"GET /server_types",
			"POST /ssh_keys",
			"POST /servers",
			"GET /servers/22",
			"GET /servers/22",
			"GET /servers/22",
			"GET /servers/22",
			"POST /servers/22/actions/create_image",
			"GET /actions/33",
			"GET /actions/33",
			"DELETE /servers/22",
			"DELETE /ssh_keys/11",
			"GET /images",
			"DELETE /images/4",
		]);
		expect(waits).toEqual([10_000, 10_000, 10_000, 10_000]);
		const create = JSON.parse(fake.calls[2]?.body ?? "{}");
		expect(create).toMatchObject({
			image: "ubuntu-24.04",
			location: "nbg1",
			server_type: "cx23",
			ssh_keys: [11],
			user_data: plan.userData,
		});
		expect(JSON.parse(fake.calls[7]?.body ?? "{}")).toEqual({
			description: plan.snapshotDescription,
			labels: plan.snapshotLabels,
			type: "snapshot",
		});
		expect(log.join("\n")).not.toContain("secret-token");
	});

	test("a bake that never powers off times out; the builder and key are deleted", async () => {
		const fake = fakeHetzner({ serverStatuses: [] });
		const { run } = runWith(fake);
		await expect(run).rejects.toThrow(
			"did not power off the builder within 1 min"
		);
		const called = paths(fake.calls);
		expect(called).not.toContain("POST /servers/22/actions/create_image");
		expect(called.slice(-2)).toEqual([
			"DELETE /servers/22",
			"DELETE /ssh_keys/11",
		]);
		expect(called).not.toContain("GET /images");
	});

	test("a failed snapshot action fails the run and still cleans up", async () => {
		const fake = fakeHetzner({
			actionStatuses: ["error"],
			serverStatuses: ["running", "off"],
		});
		const { run } = runWith(fake);
		await expect(run).rejects.toThrow("The snapshot failed: disk full");
		expect(paths(fake.calls).slice(-2)).toEqual([
			"DELETE /servers/22",
			"DELETE /ssh_keys/11",
		]);
	});
});

describe("build env", () => {
	test("DRY_RUN, a trimmed token and GS_IMAGE; a bad location is refused", () => {
		expect(() => readGoldenBuildEnv({ GOLDEN_LOCATION: "mars1" })).toThrow(
			'GOLDEN_LOCATION "mars1" is not a location id'
		);
		expect(
			readGoldenBuildEnv({
				GOLDEN_LOCATION: " hel1 ",
				GS_IMAGE: "123",
				HCLOUD_TOKEN: " t ",
			})
		).toEqual({
			dryRun: false,
			location: "hel1",
			protectImageId: "123",
			token: "t",
		});
		expect(readGoldenBuildEnv({ DRY_RUN: "1" })).toEqual({
			dryRun: true,
			location: undefined,
			protectImageId: null,
			token: undefined,
		});
	});
});
