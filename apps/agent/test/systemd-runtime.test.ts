import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { constants } from "node:fs";
import {
	chmod,
	mkdir,
	open,
	readFile,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
} from "@alchemy/shared/protocol";
import { parseAgentConfig } from "../src/config";
import { AgentError } from "../src/errors";
import { GameManager } from "../src/game";
import { persistState } from "../src/game-files";
import { runtimeFeatures } from "../src/runtime/create-driver";
import {
	assertConsoleDirSafe,
	type CommandRunner,
	parseUnitStatus,
	SystemdDriver,
} from "../src/runtime/systemd";
import type { ExecResult } from "../src/util";
import { tempDir, waitFor } from "./helpers";

/**
 * Alchemy-OSS/alchemy#55: the `systemd` runtime follows an operator's
 * existing unit (an adopted server). It never installs, removes, wipes or
 * starts it by itself, and the agent leaving does not stop the game.
 */

const UNIT = "game-test.service";

const CONFIG: GameRuntimeConfig = GameRuntimeConfigSchema.parse({
	autoStart: true,
	cpuLimit: 1,
	dataMountPath: "/home/steam/tf-dedicated",
	env: {},
	fileOwner: "1001:1001",
	gameId: "tf2",
	image: "adopted",
	memoryLimitMb: 0,
	ports: [{ port: 27_015, protocol: "udp" }],
	query: "a2s",
	startedPattern: "",
	stopCommand: "",
});

function ok(stdout = ""): ExecResult {
	return { code: 0, stderr: "", stdout, timedOut: false };
}

function show(activeState: string, result = "success", exit = 0): string {
	return [
		`ActiveState=${activeState}`,
		"LoadState=loaded",
		`Result=${result}`,
		`ExecMainStatus=${exit}`,
		"ControlGroup=/system.slice/game-test.service",
	].join("\n");
}

/** A fake `systemctl`: one unit whose state the test sets. */
class FakeSystemd {
	state = "active";
	result = "success";
	exit = 0;
	loaded = true;
	readonly calls: string[][] = [];
	follows = 0;
	unfollows = 0;
	lines: ((line: string) => void) | null = null;

	readonly run: CommandRunner = (args) => {
		this.calls.push(args);
		const [, verb] = args;
		if (verb === "show") {
			const text = show(this.state, this.result, this.exit);
			return Promise.resolve(
				ok(this.loaded ? text : text.replace("loaded", "not-found"))
			);
		}
		if (verb === "start") {
			this.state = "active";
		}
		if (verb === "stop") {
			this.state = "inactive";
			this.result = "success";
		}
		if (verb === "kill") {
			this.state = "failed";
			this.result = "signal";
		}
		return Promise.resolve(ok());
	};

	driver(consoleFifo: string | null = null): SystemdDriver {
		return new SystemdDriver({
			consoleFifo,
			follow: (_unit, onLine) => {
				this.follows += 1;
				this.lines = onLine;
				return () => {
					this.unfollows += 1;
				};
			},
			readText: (path) =>
				Promise.resolve(
					path.endsWith("memory.current") ? "1048576\n" : "usage_usec 5000\n"
				),
			run: this.run,
			timings: { downGraceMs: 30, pollMs: 5 },
			unit: UNIT,
		});
	}

	verbs(): string[] {
		return this.calls.map((args) => args[1] ?? "");
	}
}

describe("parseUnitStatus", () => {
	test("reads the state, result, exit status and cgroup", () => {
		expect(parseUnitStatus(show("failed", "exit-code", 3))).toEqual({
			activeState: "failed",
			controlGroup: "/system.slice/game-test.service",
			exitStatus: 3,
			loadState: "loaded",
			result: "exit-code",
		});
	});

	test("missing values fall back", () => {
		expect(parseUnitStatus("")).toEqual({
			activeState: "unknown",
			controlGroup: "",
			exitStatus: null,
			loadState: "unknown",
			result: "",
		});
	});
});

describe("SystemdDriver", () => {
	test("attach follows a running unit and ignores a stopped one", async () => {
		const fake = new FakeSystemd();
		const driver = fake.driver();
		fake.state = "inactive";
		expect(await driver.attach(CONFIG, () => undefined)).toBeNull();
		fake.state = "activating";
		const handle = await driver.attach(CONFIG, () => undefined);
		expect(handle).not.toBeNull();
		expect(fake.follows).toBe(1);
		handle?.release?.();
		expect(await handle?.exited).toBeNull();
		expect(fake.unfollows).toBe(1);
	});

	test("never removes, reinstalls or runs commands in the game", async () => {
		const driver = new FakeSystemd().driver();
		await expect(driver.remove()).rejects.toBeInstanceOf(AgentError);
		await expect(driver.exec()).rejects.toBeInstanceOf(AgentError);
		await driver.install();
	});

	test("launch starts a stopped unit without waiting for it", async () => {
		const fake = new FakeSystemd();
		fake.state = "inactive";
		const handle = await fake.driver().launch(CONFIG, () => undefined);
		expect(fake.calls).toContainEqual([
			"systemctl",
			"start",
			"--no-block",
			UNIT,
		]);
		handle.release?.();
	});

	test("launch refuses a unit that is not installed", async () => {
		const fake = new FakeSystemd();
		fake.loaded = false;
		fake.state = "inactive";
		await expect(fake.driver().launch(CONFIG, () => undefined)).rejects.toThrow(
			"not installed"
		);
		expect(fake.verbs()).not.toContain("start");
	});

	test("a short restart is not an exit; a lasting stop is", async () => {
		const fake = new FakeSystemd();
		const handle = await fake.driver().attach(CONFIG, () => undefined);
		if (!handle) {
			throw new Error("expected a handle");
		}
		let exited = false;
		handle.exited.then(() => {
			exited = true;
		});
		// Polls, not sleeps: two polls down (under the grace), then enough
		// polls up to pass the grace.
		const polled = (more: number) => {
			const target = fake.calls.length + more;
			return waitFor(() => fake.calls.length >= target, { intervalMs: 1 });
		};
		fake.state = "inactive";
		await polled(2);
		fake.state = "active";
		await polled(12);
		expect(exited).toBe(false);
		fake.state = "failed";
		fake.result = "exit-code";
		fake.exit = 2;
		expect(await handle.exited).toBe(2);
		expect(handle.stoppedOutside?.()).toBe(false);
	});

	test("a clean stop by the operator is not a crash", async () => {
		const fake = new FakeSystemd();
		const handle = await fake.driver().attach(CONFIG, () => undefined);
		fake.state = "inactive";
		fake.result = "success";
		await handle?.exited;
		expect(handle?.stoppedOutside?.()).toBe(true);
	});

	test("terminate stops the unit through systemd", async () => {
		const fake = new FakeSystemd();
		const handle = await fake.driver().attach(CONFIG, () => undefined);
		await handle?.terminate(10);
		await handle?.exited;
		expect(fake.verbs()).toContain("stop");
		expect(handle?.stoppedOutside?.()).toBe(false);
	});

	test("usage reads the unit's cgroup", async () => {
		const fake = new FakeSystemd();
		const driver = fake.driver();
		const handle = await driver.attach(CONFIG, () => undefined);
		const usage = await driver.usage(handle);
		expect(usage.memoryBytes).toBe(1_048_576);
		handle?.release?.();
	});

	test("without a console FIFO the console is read-only", async () => {
		const fake = new FakeSystemd();
		const handle = await fake.driver(null).attach(CONFIG, () => undefined);
		await expect(handle?.write("status")).rejects.toThrow("read-only");
		handle?.release?.();
	});
});

describe("SystemdDriver console FIFO", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanup();
	});

	function mkfifo(path: string): void {
		const made = Bun.spawnSync(["mkfifo", path]);
		if (made.exitCode !== 0) {
			throw new Error(`mkfifo failed: ${made.stderr.toString()}`);
		}
	}

	test("writes one line to the game's stdin", async () => {
		const fifo = join(dir, "console.fifo");
		mkfifo(fifo);
		// The game's side: a reader holds the FIFO open. Distinct flag bits,
		// so the sum is the bitwise or.
		const reader = await open(fifo, constants.O_RDONLY + constants.O_NONBLOCK);
		try {
			const fake = new FakeSystemd();
			const handle = await fake.driver(fifo).attach(CONFIG, () => undefined);
			await handle?.write("status");
			const buffer = Buffer.alloc(64);
			const { bytesRead } = await reader.read(buffer, 0, 64, null);
			expect(buffer.subarray(0, bytesRead).toString()).toBe("status\n");
			handle?.release?.();
		} finally {
			await reader.close();
		}
	});

	test("reports a game that is not reading its console", async () => {
		const fifo = join(dir, "console.fifo");
		mkfifo(fifo);
		const fake = new FakeSystemd();
		const handle = await fake.driver(fifo).attach(CONFIG, () => undefined);
		await expect(handle?.write("status")).rejects.toThrow(
			"not reading its console"
		);
		handle?.release?.();
	});

	const posix = process.platform !== "win32";

	test.skipIf(!posix)(
		"never writes through a symlink at the FIFO's path",
		async () => {
			const target = join(dir, "target.txt");
			await writeFile(target, "untouched\n");
			const fifo = join(dir, "console.fifo");
			await symlink(target, fifo);
			const fake = new FakeSystemd();
			const handle = await fake.driver(fifo).attach(CONFIG, () => undefined);
			await expect(handle?.write("evil")).rejects.toThrow("not a pipe");
			expect(await readFile(target, "utf8")).toBe("untouched\n");
			handle?.release?.();
		}
	);

	test.skipIf(!posix)("never writes to a file that is not a pipe", async () => {
		const fifo = join(dir, "console.fifo");
		await writeFile(fifo, "untouched\n");
		const fake = new FakeSystemd();
		const handle = await fake.driver(fifo).attach(CONFIG, () => undefined);
		await expect(handle?.write("evil")).rejects.toThrow("not a pipe");
		expect(await readFile(fifo, "utf8")).toBe("untouched\n");
		handle?.release?.();
	});

	test.skipIf(!posix)(
		"refuses a FIFO in a folder others can write to",
		async () => {
			const open777 = join(dir, "open");
			await mkdir(open777);
			await chmod(open777, 0o777);
			const fifo = join(open777, "console.fifo");
			mkfifo(fifo);
			const reader = await open(
				fifo,
				constants.O_RDONLY + constants.O_NONBLOCK
			);
			try {
				const fake = new FakeSystemd();
				const handle = await fake.driver(fifo).attach(CONFIG, () => undefined);
				await expect(handle?.write("status")).rejects.toThrow(
					"can be changed by other users"
				);
				handle?.release?.();
			} finally {
				await reader.close();
			}
		}
	);

	test.skipIf(!posix)(
		"a sticky open folder is fine above the FIFO's folder only",
		async () => {
			const sticky = join(dir, "sticky");
			await mkdir(sticky);
			await chmod(sticky, 0o1777);
			await expect(assertConsoleDirSafe(sticky)).rejects.toThrow(
				"can be changed by other users"
			);
			const inner = join(sticky, "inner");
			await mkdir(inner);
			await chmod(inner, 0o755);
			await assertConsoleDirSafe(inner);
		}
	);
});

describe("GameManager with an adopted unit", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanup();
	});

	function manager(fake: FakeSystemd) {
		return new GameManager({
			dataDir: join(dir, "data"),
			driver: fake.driver(),
			emit: () => undefined,
			stateDir: join(dir, "state"),
			timings: { crashRestartDelayMs: 1, startedFallbackMs: 1 },
		});
	}

	test("a welcome never starts a stopped unit", async () => {
		const fake = new FakeSystemd();
		fake.state = "inactive";
		const game = manager(fake);
		await game.init();
		await game.onWelcome(CONFIG);
		expect(game.isRunning).toBe(false);
		expect(fake.verbs()).not.toContain("start");
	});

	test("re-attaches when the operator starts the unit", async () => {
		const fake = new FakeSystemd();
		fake.state = "inactive";
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		expect(game.isRunning).toBe(false);
		fake.state = "active";
		expect(await game.reattach()).toBe(true);
		expect(game.state).toBe("running");
		await game.shutdown();
	});

	test("the agent leaving does not stop the game", async () => {
		const fake = new FakeSystemd();
		await persistState(join(dir, "state"), {
			config: CONFIG,
			desiredRunning: true,
		});
		const game = manager(fake);
		await game.init();
		expect(game.state).toBe("running");
		await game.shutdown();
		expect(fake.verbs()).not.toContain("stop");
		expect(fake.verbs()).not.toContain("kill");
		expect(fake.unfollows).toBe(1);
		expect(fake.state).toBe("active");
	});

	test("refuses a reinstall without touching the game", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		await expect(game.reinstall(true)).rejects.toThrow("never reinstalled");
		expect(fake.verbs()).not.toContain("stop");
		expect(game.isRunning).toBe(true);
		await game.shutdown();
	});

	test("a config change does not restart the game", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		await game.applyConfig(CONFIG, true);
		expect(fake.verbs()).not.toContain("stop");
		await game.shutdown();
	});

	test("an operator stop is a stop, and no restart follows", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		fake.state = "inactive";
		await waitFor(() => game.state === "stopped");
		expect(game.restartPending).toBe(false);
		expect(fake.verbs()).not.toContain("start");
	});

	test("a crash is reported and left to the unit's own restarts", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		fake.state = "failed";
		fake.result = "exit-code";
		fake.exit = 1;
		await waitFor(() => game.state === "crashed");
		expect(game.restartPending).toBe(false);
		expect(fake.verbs()).not.toContain("start");
	});

	test("the hung-server check never restarts it", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		let decided = false;
		expect(
			await game.restartUnresponsive(() => {
				decided = true;
			})
		).toBe(false);
		expect(decided).toBe(false);
		await game.shutdown();
	});

	test("a power stop and start go through systemd", async () => {
		const fake = new FakeSystemd();
		const game = manager(fake);
		await game.onWelcome(CONFIG);
		await game.stop();
		expect(game.state).toBe("stopped");
		expect(fake.state).toBe("inactive");
		await game.start();
		expect(fake.state).toBe("active");
		await game.shutdown();
	});
});

describe("systemd agent settings", () => {
	const env = {
		AGENT_CONTROL_PLANE_URL: "https://api.example.com",
		AGENT_SERVER_ID: "srv_1",
		AGENT_TOKEN: "0123456789abcdef",
	};

	test("the systemd runtime needs a valid unit name", () => {
		expect(() =>
			parseAgentConfig({ ...env, AGENT_RUNTIME: "systemd" })
		).toThrow("AGENT_SYSTEMD_UNIT");
		expect(() =>
			parseAgentConfig({
				...env,
				AGENT_RUNTIME: "systemd",
				AGENT_SYSTEMD_UNIT: "bad unit;rm",
			})
		).toThrow();
		const config = parseAgentConfig({
			...env,
			AGENT_HIDDEN_NAMES: "api.cfg",
			AGENT_RUNTIME: "systemd",
			AGENT_SYSTEMD_CONSOLE: "/run/alchemy-console/game.fifo",
			AGENT_SYSTEMD_UNIT: "game-test.service",
		});
		expect(config.runtime).toBe("systemd");
		expect(config.systemdUnit).toBe("game-test.service");
		expect(config.systemdConsole).toBe(
			resolve("/run/alchemy-console/game.fifo")
		);
	});

	test("the systemd runtime refuses to start without hidden names", () => {
		const adopted = {
			...env,
			AGENT_RUNTIME: "systemd",
			AGENT_SYSTEMD_UNIT: "game-test.service",
		};
		for (const missing of [undefined, "", " , ,"]) {
			expect(() =>
				parseAgentConfig({ ...adopted, AGENT_HIDDEN_NAMES: missing })
			).toThrow("AGENT_HIDDEN_NAMES is required");
		}
		// An explicit opt-out starts with nothing hidden.
		for (const none of ["none", " NONE "]) {
			expect(
				parseAgentConfig({ ...adopted, AGENT_HIDDEN_NAMES: none }).hiddenNames
			).toEqual([]);
		}
		expect(
			parseAgentConfig({ ...adopted, AGENT_HIDDEN_NAMES: "api.cfg,databases" })
				.hiddenNames
		).toEqual(["api.cfg", "databases"]);
		// Other runtimes keep it optional.
		expect(parseAgentConfig(env).hiddenNames).toEqual([]);
	});

	test("hidden names and the query host", () => {
		const config = parseAgentConfig({
			...env,
			AGENT_HIDDEN_NAMES: "api.cfg, secrets ,",
			AGENT_QUERY_HOST: "10.0.0.4",
		});
		expect(config.hiddenNames).toEqual(["api.cfg", "secrets"]);
		expect(config.queryHost).toBe("10.0.0.4");
		const plain = parseAgentConfig(env);
		expect(plain.hiddenNames).toEqual([]);
		expect(plain.queryHost).toBeNull();
		expect(() =>
			parseAgentConfig({ ...env, AGENT_HIDDEN_NAMES: "a/b" })
		).toThrow();
	});

	test("an adopted agent offers no SFTP, host shutdown or databases", () => {
		const features = runtimeFeatures("systemd", [
			"players",
			"sftp",
			"prepare-shutdown",
			"databases",
		]);
		expect(features).toEqual(["players"]);
		expect(runtimeFeatures("docker", ["sftp"])).toEqual(["sftp"]);
	});
});
