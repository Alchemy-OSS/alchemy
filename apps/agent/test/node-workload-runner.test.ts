import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { NodeAgentStatus } from "@alchemy/shared/nodes";

import { NodeHost } from "../src/node/node-host";
import { EgressMeter } from "../src/node/usage";
import { WORKLOAD_CONTAINER } from "../src/node/workload-args";
import { scrub, WorkloadRunner } from "../src/node/workload-runner";
import { tempDir } from "./helpers";
import {
	FakeHostCommands,
	pinned,
	SECRET_ENV,
	SIDECAR_IMAGE,
	SIDECAR_SECRET,
	testAgentWorkload,
	WORKLOAD_IMAGE,
} from "./node-fakes";

const PROBE_URL = /^http:\/\/172\.29\.0\.\d+:7980\/healthz$/;

/**
 * A Ryu node's workload runner (N-1, N-4) on a host faked at the command
 * line (./node-fakes.ts): caps first, then the network under the egress
 * policy, then the images by digest and the containers; env only through
 * a root-only file deleted right after; health, image changes that keep
 * the data, pull failures with secrets scrubbed, and the monthly egress
 * cut.
 */

const SIDECAR = "alchemy-sidecar-tunnel";

describe("WorkloadRunner", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	let runner: WorkloadRunner | null = null;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		runner?.stop();
		runner = null;
		await cleanup();
	});

	function world(options: { healthy?: boolean } = {}) {
		const host = new FakeHostCommands();
		const reports: NodeAgentStatus[] = [];
		const probes: string[] = [];
		const state = { healthy: options.healthy ?? true };
		const make = () =>
			new WorkloadRunner({
				host: new NodeHost({
					cgroupDir: join(dir, "cgroup"),
					cpus: 2,
					envDir: join(dir, "env"),
					run: host.run,
					sliceUnitPath: join(dir, "alchemy_workload.slice"),
					workloadDataDir: join(dir, "data", "workload"),
				}),
				meter: new EgressMeter({
					bootId: async () => "boot-1",
					file: join(dir, "state", "node-egress.json"),
				}),
				onStatus: (status) => reports.push(status),
				probe: (url) => {
					probes.push(url);
					return Promise.resolve(state.healthy);
				},
				stateFile: join(dir, "state", "node-workload.json"),
			});
		runner = make();
		return { host, make, probes, reports, runner, state };
	}

	test("apply: caps, network under the egress policy, pulls by digest, then the containers", async () => {
		const { host, probes, reports, runner: r } = world();
		await r.apply(testAgentWorkload());
		const lines = host.lines();
		const first = (text: string) =>
			lines.findIndex((line) => line.includes(text));
		// Caps before anything runs.
		expect(first("set-property alchemy_workload.slice CPUQuota=100%")).toBe(
			first("systemctl set-property")
		);
		expect(first("tc class replace")).toBeGreaterThan(-1);
		expect(first("systemctl set-property")).toBeLessThan(first("docker run"));
		expect(first("tc qdisc")).toBeLessThan(first("docker run"));
		// The egress policy was missing: its unit ran again before the network was used.
		expect(first("systemctl restart alchemy-egress.service")).toBeLessThan(
			first("docker run")
		);
		// The data volume is bound to the data dir (a Hetzner node's Volume) before the run.
		expect(host.dataVolumeDevice).toBe(join(dir, "data", "workload"));
		expect(first("docker volume create")).toBeLessThan(first("docker run"));
		expect(host.pulled).toEqual([WORKLOAD_IMAGE, SIDECAR_IMAGE]);
		expect([...host.containers.keys()].sort()).toEqual(
			[SIDECAR, WORKLOAD_CONTAINER].sort()
		);
		// Env only through the file, which is gone after `docker run`.
		expect(host.containers.get(WORKLOAD_CONTAINER)?.envFile).toBe(
			`RYU_BOOTSTRAP_KEY=${SECRET_ENV}\nRYU_NODE_NAME=trial-1\n`
		);
		expect(host.containers.get(SIDECAR)?.envFile).toBe(
			`TUNNEL_TOKEN=${SIDECAR_SECRET}\n`
		);
		for (const line of lines) {
			expect(line).not.toContain(SECRET_ENV);
			expect(line).not.toContain(SIDECAR_SECRET);
		}
		expect(await readdir(join(dir, "env"))).toEqual([]);
		// Healthy: running, with the time of the first passing probe.
		expect(probes[0]).toMatch(PROBE_URL);
		const last = reports.at(-1);
		expect(last).toMatchObject({
			failure: null,
			generation: 1,
			state: "running",
			type: "node.status",
		});
		expect(last?.healthyAt).toBeNumber();
	});

	test("the same workload again changes nothing; a new image recreates only the main container", async () => {
		const { host, runner: r } = world();
		await r.apply(testAgentWorkload());
		const sidecarIp = host.containers.get(SIDECAR)?.ip;
		const runs = () =>
			host.lines().filter((line) => line.startsWith("docker run")).length;
		expect(runs()).toBe(2);
		await r.apply(testAgentWorkload());
		expect(runs()).toBe(2);
		const image = pinned("ryu-core", "b");
		await r.apply(testAgentWorkload({ generation: 2, image }));
		expect(runs()).toBe(3);
		expect(host.containers.get(WORKLOAD_CONTAINER)?.image).toBe(image);
		expect(host.containers.get(SIDECAR)?.ip).toBe(sidecarIp);
		// The data volume is the same named volume (no new one per image).
		const run = host.commands.filter((cmd) => cmd[1] === "run").at(-1) ?? [];
		expect(run.join(" ")).toContain(
			"--volume alchemy-workload-data:/var/lib/ryu"
		);
	});

	test("an unhealthy workload is reported unhealthy, with no healthyAt", async () => {
		const { reports, runner: r, state } = world({ healthy: false });
		await r.apply(testAgentWorkload());
		expect(reports.at(-1)).toMatchObject({
			healthyAt: null,
			state: "unhealthy",
		});
		state.healthy = true;
		await r.checkHealth();
		expect(reports.at(-1)?.state).toBe("running");
		expect(reports.at(-1)?.healthyAt).toBeNumber();
	});

	test("without the egress policy on the bridge nothing runs", async () => {
		const { host, reports, runner: r } = world();
		host.egressPolicyWorks = false;
		await r.apply(testAgentWorkload());
		expect(host.containers.size).toBe(0);
		expect(host.pulled).toEqual([]);
		expect(reports.at(-1)?.state).toBe("exited");
	});

	test("a pull failure is image_pull_failed with every env value scrubbed; the old container keeps running", async () => {
		const { host, reports, runner: r } = world();
		await r.apply(testAgentWorkload());
		const image = pinned("ryu-core", "e");
		host.pullFailures.set(
			image,
			`manifest unknown (auth ${SECRET_ENV} ${SIDECAR_SECRET})`
		);
		await r.apply(testAgentWorkload({ generation: 2, image }));
		const last = reports.at(-1);
		expect(last?.failure?.code).toBe("image_pull_failed");
		expect(last?.failure?.message).toContain("manifest unknown");
		expect(last?.failure?.message).not.toContain(SECRET_ENV);
		expect(last?.failure?.message).not.toContain(SIDECAR_SECRET);
		expect(last?.state).toBe("running");
		expect(last?.healthyAt).toBeNull();
		expect(host.containers.get(WORKLOAD_CONTAINER)?.image).toBe(WORKLOAD_IMAGE);
	});

	test("the monthly egress cap cuts the workload off and says so", async () => {
		const { host, reports, runner: r } = world();
		await r.apply(
			testAgentWorkload({
				limits: {
					cpuPercent: 50,
					egressGbPerMonth: 1,
					egressMbps: 20,
					memoryMb: 1024,
				},
			})
		);
		host.counterBytes = 400_000_000;
		await r.meter();
		expect(r.status().usage.egressBytesThisMonth).toBe(400_000_000);
		expect(r.status().limitHit).toBeNull();
		host.counterBytes = 1_100_000_000;
		await r.meter();
		expect(reports.at(-1)?.limitHit).toBe("egress");
		expect(
			[...host.rules].some((rule) =>
				rule.startsWith(
					"filter ALCHEMY-NODE-QUOTA -i alchemynode0 ! -o alchemynode0 -j DROP"
				)
			)
		).toBe(true);
	});

	test("the caps of the last workload are applied at boot, before the control plane answers", async () => {
		const first = world();
		await first.runner.apply(testAgentWorkload());
		first.runner.stop();
		const host = new FakeHostCommands();
		const rebooted = new WorkloadRunner({
			host: new NodeHost({
				cgroupDir: join(dir, "cgroup"),
				cpus: 2,
				envDir: join(dir, "env"),
				run: host.run,
				sliceUnitPath: join(dir, "alchemy_workload.slice"),
				workloadDataDir: join(dir, "data", "workload"),
			}),
			meter: new EgressMeter({
				bootId: async () => "boot-2",
				file: join(dir, "state", "node-egress.json"),
			}),
			onStatus: () => undefined,
			stateFile: join(dir, "state", "node-workload.json"),
		});
		runner = rebooted;
		await rebooted.start();
		const lines = host.lines();
		expect(lines.some((line) => line.includes("MemoryMax=1024M"))).toBe(true);
		expect(lines.some((line) => line.startsWith("tc class replace"))).toBe(
			true
		);
		expect(lines.some((line) => line.startsWith("docker run"))).toBe(false);
	});

	test("no workload: the managed containers are removed", async () => {
		const { host, runner: r } = world();
		await r.apply(testAgentWorkload());
		await r.apply(null);
		expect(host.containers.size).toBe(0);
	});

	test("scrub replaces the longest secret first and ignores very short ones", () => {
		expect(scrub("a abc abcdef", ["abcd", "abcdef", "a"])).toBe(
			"a abc [redacted]"
		);
	});
});
