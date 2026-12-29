import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { STEAM_RUNNER_IMAGE } from "@alchemy/shared/game-template-runner";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
} from "@alchemy/shared/protocol";
import { runtimeFeatures } from "../src/runtime/create-driver";
import {
	CUSTOMER_IMAGE_LIMITS,
	customerImageArgs,
	imageInfoIssue,
} from "../src/runtime/customer-image";
import { DockerDriver } from "../src/runtime/docker";
import { buildRunArgs, configHash } from "../src/runtime/docker-args";
import { tempDir } from "./helpers";

const IMAGE = `docker.io/owner/game@sha256:${"a".repeat(64)}`;
const OLD_IMAGE = `docker.io/owner/game@sha256:${"b".repeat(64)}`;
const GOOD_INFO = {
	Architecture: "amd64",
	Config: { Volumes: { "/srv/game": {} } },
	Os: "linux",
	Size: 1000,
};

function config(overrides: Partial<GameRuntimeConfig> = {}): GameRuntimeConfig {
	return GameRuntimeConfigSchema.parse({
		autoStart: true,
		container: { capAdd: [] },
		cpuLimit: 2,
		dataMountPath: "/srv/game",
		env: { HOME: "/srv/game" },
		fileOwner: "1500:1500",
		gameId: "custom-steam",
		image: IMAGE,
		memoryLimitMb: 4096,
		ports: [{ port: 27_015, protocol: "udp" }],
		query: "none",
		startedPattern: "",
		stopCommand: "",
		...overrides,
	});
}

const codeOf = (error: unknown) => (error as { code?: string }).code;

function thrownCode(run: () => unknown): string | undefined {
	let code: string | undefined;
	try {
		run();
	} catch (error) {
		code = codeOf(error);
	}
	return code;
}

describe("run arguments of a customer's image", () => {
	const args = buildRunArgs(config(), { dataDir: "/d", hash: "h" });

	test("its own user, a read-only system, no capability, no pull", () => {
		const text = args.join(" ");
		expect(text).toContain("--user 1500:1500 --read-only --no-healthcheck");
		expect(text).toContain("--pull never");
		expect(text).toContain("--cap-drop ALL");
		expect(text).toContain("no-new-privileges:true");
		expect(args).not.toContain("--cap-add");
		expect(args).not.toContain("--privileged");
		expect(args.at(-1)).toBe(IMAGE);
	});

	test("the flags come before the image, so a command cannot change them", () => {
		const withCommand = buildRunArgs(config({ command: ["--user", "0:0"] }), {
			dataDir: "/d",
			hash: "h",
		});
		expect(withCommand.indexOf("--user")).toBeLessThan(
			withCommand.indexOf(IMAGE)
		);
		expect(withCommand.slice(-3)).toEqual([IMAGE, "--user", "0:0"]);
	});

	test("our own images keep their arguments", () => {
		const own = config({ image: STEAM_RUNNER_IMAGE });
		expect(customerImageArgs(own)).toEqual([]);
		expect(buildRunArgs(own, { dataDir: "/d", hash: "h" })).not.toContain(
			"--read-only"
		);
	});

	test("the user is part of the config hash", () => {
		expect(configHash(config({ fileOwner: "1600:1600" }), "/d")).not.toBe(
			configHash(config(), "/d")
		);
	});
});

describe("a config that breaks a rule is refused", () => {
	const cases: [string, Partial<GameRuntimeConfig>][] = [
		["another registry", { image: IMAGE.replace("docker.io", "example.com") }],
		["a tag", { image: "docker.io/owner/game:latest" }],
		["root", { fileOwner: "0:0" }],
		["no user", { fileOwner: "" }],
		["a system folder", { dataMountPath: "/etc" }],
		["a capability", { container: { capAdd: ["CHOWN"], pidsLimit: 512 } }],
		["a mount", { extraMounts: [{ source: "x", target: "/y" }] }],
	];
	for (const [name, overrides] of cases) {
		test(name, () => {
			const bad = config(overrides);
			const options = { dataDir: "/d", hash: "h" };
			expect(thrownCode(() => buildRunArgs(bad, options))).toBe(
				"invalid_params"
			);
			expect(thrownCode(() => configHash(bad, "/d"))).toBe("invalid_params");
		});
	}
});

describe("what an image on disk must be", () => {
	const issue = (change: object) =>
		imageInfoIssue({ ...GOOD_INFO, ...change }, "/srv/game", 2000);

	test("linux/amd64, small enough, no volume elsewhere", () => {
		expect(issue({})).toBeNull();
		expect(issue({ Config: null })).toBeNull();
		expect(issue({ Architecture: "arm64" })).not.toBeNull();
		expect(issue({ Os: "windows" })).not.toBeNull();
		expect(issue({ Size: 2001 })).not.toBeNull();
		expect(issue({ Size: undefined })).not.toBeNull();
		expect(issue({ Config: { Volumes: { "/var/lib/x": {} } } })).not.toBeNull();
	});
});

describe("installing a customer's image", () => {
	let dir: string;
	let cleanup: () => Promise<void>;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	/** A fake `docker`: `pull` runs `pull`, the image exists after it. */
	async function fakeDocker(
		info: object,
		pull = `touch "${dir}/pulled"`
	): Promise<string> {
		const path = join(dir, "docker");
		await writeFile(join(dir, "info.json"), JSON.stringify(info));
		await writeFile(
			path,
			[
				"#!/bin/sh",
				`echo "$@" >> "${dir}/calls"`,
				`if [ "$1" = "pull" ]; then ${pull}; exit 0; fi`,
				'if [ "$1 $2" = "image inspect" ]; then',
				`  [ -f "${dir}/pulled" ] && cat "${dir}/info.json" && exit 0`,
				"  exit 1",
				"fi",
				"exit 0",
				"",
			].join("\n")
		);
		await chmod(path, 0o755);
		return path;
	}

	const calls = async () => {
		const file = Bun.file(join(dir, "calls"));
		return (await file.exists()) ? (await file.text()).split("\n") : [];
	};

	const install = async (
		docker: string,
		free: () => number | null,
		overrides: Partial<GameRuntimeConfig> = {}
	) => {
		const driver = new DockerDriver({
			customerImages: {
				freeBytes: () => Promise.resolve(free()),
				limits: { ...CUSTOMER_IMAGE_LIMITS, checkEveryMs: 10 },
			},
			dataDir: dir,
			docker,
			requireImageDigest: true,
		});
		const { signal } = new AbortController();
		return await driver
			.install(config(overrides), () => undefined, signal)
			.then(() => "installed", codeOf);
	};
	const plenty = () => 100 * 1024 ** 3;

	test("pulls an image that keeps the rules", async () => {
		const docker = await fakeDocker(GOOD_INFO);
		expect(await install(docker, plenty)).toBe("installed");
		expect(await calls()).toContain(`pull ${IMAGE}`);
	});

	test("does not even call docker for a config that breaks a rule", async () => {
		const docker = await fakeDocker(GOOD_INFO);
		const bad = { fileOwner: "0:0" };
		expect(await install(docker, plenty, bad)).toBe("invalid_params");
		expect(await calls()).toEqual([]);
	});

	test("a short or unknown disk refuses before the pull", async () => {
		const docker = await fakeDocker(GOOD_INFO);
		expect(await install(docker, () => 1024 ** 3)).toBe("disk_full");
		expect(await install(docker, () => null)).toBe("disk_full");
		expect(await calls()).not.toContain(`pull ${IMAGE}`);
	});

	test("a pull is stopped when the disk runs low", async () => {
		const docker = await fakeDocker(GOOD_INFO, "exec sleep 20");
		let reads = 0;
		const shrinking = () => {
			reads += 1;
			return reads === 1 ? plenty() : 1024 ** 3;
		};
		expect(await install(docker, shrinking)).toBe("disk_full");
	});

	test("an image for another platform is deleted again", async () => {
		const docker = await fakeDocker({ ...GOOD_INFO, Architecture: "arm64" });
		expect(await install(docker, plenty)).toBe("invalid_params");
		expect(await calls()).toContain(`image rm ${IMAGE}`);
	});

	test("the image of the container before is deleted", async () => {
		const docker = join(dir, "docker");
		const old = {
			Config: {
				Image: OLD_IMAGE,
				Labels: { "alchemy.customer-image": "true" },
			},
			State: { Running: false },
		};
		await writeFile(join(dir, "old.json"), JSON.stringify(old));
		await writeFile(
			docker,
			[
				"#!/bin/sh",
				`echo "$@" >> "${dir}/calls"`,
				`if [ "$1" = "inspect" ]; then cat "${dir}/old.json"; fi`,
				'if [ "$1" = "run" ]; then echo "stop here" >&2; exit 1; fi',
				"exit 0",
				"",
			].join("\n")
		);
		await chmod(docker, 0o755);
		const driver = new DockerDriver({ dataDir: join(dir, "data"), docker });
		// The fake `docker run` fails: only what was deleted before it counts.
		await driver.launch(config(), () => undefined).catch(() => undefined);
		const seen = await calls();
		expect(seen).toContain(`image rm ${OLD_IMAGE}`);
		expect(seen).not.toContain(`image rm ${IMAGE}`);
		// Volumes the image declared go with its container.
		expect(seen).toContain("rm --force --volumes alchemy-game");
	});
});

describe("the feature", () => {
	test("an adopted server's agent does not offer it", () => {
		expect(runtimeFeatures("systemd", ["players", "custom-image"])).toEqual([
			"players",
		]);
		expect(runtimeFeatures("docker", ["custom-image"])).toEqual([
			"custom-image",
		]);
	});
});
