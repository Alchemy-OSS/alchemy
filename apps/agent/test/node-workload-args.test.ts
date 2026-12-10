import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { NODE_WORKLOAD_VOLUME } from "@alchemy/shared/nodes";

import { CpuWindow, EgressMeter, monthKey } from "../src/node/usage";
import {
	countRule,
	cutRule,
	dataVolumeCreateArgs,
	envFileContent,
	HASH_LABEL,
	iptablesArgs,
	parseCounterBytes,
	parseCpuUsageUsec,
	parseDefaultDev,
	sidecarRuns,
	slicePropertyArgs,
	tcCommands,
	WORKLOAD_CONTAINER,
	WORKLOAD_SLICE,
	workloadRun,
} from "../src/node/workload-args";
import { tempDir } from "./helpers";
import {
	SECRET_ENV,
	SIDECAR_IMAGE,
	SIDECAR_SECRET,
	testAgentWorkload,
	WORKLOAD_IMAGE,
} from "./node-fakes";

/**
 * The pure parts of a Ryu node's agent (N-1, N-4): the container
 * arguments, the env file, the caps as systemd, tc and iptables commands,
 * the parsers of their output, and the usage meters.
 */

describe("workload containers", () => {
	test("the main container: restart always, the slice, the data volume, no env on the command line", () => {
		const run = workloadRun(testAgentWorkload());
		expect(run.name).toBe(WORKLOAD_CONTAINER);
		expect(run.command).toEqual([WORKLOAD_IMAGE]);
		const args = run.args.join(" ");
		expect(args).toContain("--restart always");
		expect(args).toContain(`--cgroup-parent ${WORKLOAD_SLICE}`);
		expect(args).toContain(`--volume ${NODE_WORKLOAD_VOLUME}:/var/lib/ryu`);
		expect(args).toContain("--network-alias workload");
		expect(args).toContain("--security-opt no-new-privileges");
		expect(args).toContain(`--label ${HASH_LABEL}=${run.hash}`);
		// ports: [] publishes nothing.
		expect(args).not.toContain("--publish");
		expect(args).not.toContain(SECRET_ENV);
		expect(run.env).toEqual(testAgentWorkload().env);
	});

	test("the data volume is a named volume bound to the data dir", () => {
		expect(dataVolumeCreateArgs("/var/lib/alchemy-node/data/workload")).toEqual(
			[
				"volume",
				"create",
				"--driver",
				"local",
				"--opt",
				"type=none",
				"--opt",
				"o=bind",
				"--opt",
				"device=/var/lib/alchemy-node/data/workload",
				NODE_WORKLOAD_VOLUME,
			]
		);
		for (const bad of ["relative/dir", "/a,o=x", "/a\nb"]) {
			expect(() => dataVolumeCreateArgs(bad)).toThrow("absolute path");
		}
	});

	test("the port is published only for the protocols listed", () => {
		const { args } = workloadRun(testAgentWorkload({ publish: ["tcp"] }));
		expect(args.join(" ")).toContain("--publish 7980:7980/tcp");
		expect(args.join(" ")).not.toContain("/udp");
	});

	test("the hash changes with the image and the env, not with the caps", () => {
		const base = workloadRun(testAgentWorkload()).hash;
		expect(
			workloadRun(
				testAgentWorkload({ image: `ghcr.io/x/y@sha256:${"d".repeat(64)}` })
			).hash
		).not.toBe(base);
		expect(workloadRun(testAgentWorkload({ env: { A: "b" } })).hash).not.toBe(
			base
		);
		expect(
			workloadRun(
				testAgentWorkload({
					limits: {
						cpuPercent: 10,
						egressGbPerMonth: 1,
						egressMbps: 1,
						memoryMb: 128,
					},
				})
			).hash
		).toBe(base);
	});

	test("a sidecar: its args after the image, no volume, no published port", () => {
		const [sidecar] = sidecarRuns(testAgentWorkload({ publish: ["tcp"] }));
		expect(sidecar?.name).toBe("alchemy-sidecar-tunnel");
		expect(sidecar?.command).toEqual([
			SIDECAR_IMAGE,
			"tunnel",
			"--no-autoupdate",
			"run",
		]);
		const args = sidecar?.args.join(" ") ?? "";
		expect(args).not.toContain("--volume");
		expect(args).not.toContain("--publish");
		expect(args).not.toContain(SIDECAR_SECRET);
		expect(sidecar?.env).toEqual({ TUNNEL_TOKEN: SIDECAR_SECRET });
	});

	test("the env file has one line per value and refuses a multi-line one", () => {
		expect(envFileContent({ A: "1", B: "two words" })).toBe(
			"A=1\nB=two words\n"
		);
		expect(envFileContent({})).toBe("");
		expect(() => envFileContent({ A: "x\nB=injected" })).toThrow(
			"not a one-line value"
		);
		expect(() => envFileContent({ "bad-name": "x" })).toThrow();
	});
});

describe("caps as host commands", () => {
	test("CPU is a share of every CPU; memory without swap", () => {
		expect(
			slicePropertyArgs(
				{ cpuPercent: 50, egressGbPerMonth: 1, egressMbps: 1, memoryMb: 1024 },
				2
			)
		).toEqual([
			"set-property",
			WORKLOAD_SLICE,
			"CPUQuota=100%",
			"MemoryMax=1024M",
			"MemorySwapMax=0",
		]);
	});

	test("tc shapes the marked class to the rate on the uplink", () => {
		const commands = tcCommands("eth0", 20).map((cmd) => cmd.join(" "));
		expect(commands[0]).toBe(
			"tc qdisc replace dev eth0 root handle 1: htb default 10"
		);
		expect(commands).toContain(
			"tc class replace dev eth0 parent 1:1 classid 1:20 htb rate 20mbit ceil 20mbit"
		);
		expect(commands.at(-1)).toContain("handle 0x4e1 fw flowid 1:20");
	});

	test("iptables: the cut drops before the counter, both on traffic leaving the bridge", () => {
		expect(iptablesArgs("-I", cutRule, 1).join(" ")).toBe(
			"iptables -w -t filter -I ALCHEMY-NODE-QUOTA 1 -i alchemynode0 ! -o alchemynode0 -j DROP"
		);
		expect(iptablesArgs("-C", countRule).join(" ")).toContain(
			"--comment alchemy-node-egress"
		);
	});

	test("parsers of the counter, cpu.stat and the default route", () => {
		const listing =
			"Chain ALCHEMY-NODE-QUOTA (1 references)\n    pkts      bytes target\n      12 34567            all  --  alchemynode0 !alchemynode0 0.0.0.0/0 0.0.0.0/0 /* alchemy-node-egress */\n";
		expect(parseCounterBytes(listing)).toBe(34_567);
		expect(parseCounterBytes("Chain X\n")).toBeNull();
		expect(parseCpuUsageUsec("usage_usec 1500000\nuser_usec 1\n")).toBe(
			1_500_000
		);
		expect(parseCpuUsageUsec("nothing")).toBeNull();
		expect(parseDefaultDev("default via 10.0.0.1 dev eth0 proto dhcp")).toBe(
			"eth0"
		);
		expect(parseDefaultDev("")).toBeNull();
	});
});

describe("usage meters", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanup();
	});

	test("egress adds counter deltas, survives an agent restart, restarts at a reboot and at a new month", async () => {
		let boot = "boot-1";
		const file = join(dir, "egress.json");
		const meter = () => new EgressMeter({ bootId: async () => boot, file });
		const december = new Date("2026-12-08T10:00:00Z");
		const first = meter();
		expect(await first.total(december)).toBe(0);
		expect(await first.sample(1000, december)).toBe(1000);
		expect(await first.sample(1500, december)).toBe(1500);
		// An agent restart reads the total from disk and does not count twice.
		const restarted = meter();
		expect(await restarted.total(december)).toBe(1500);
		expect(await restarted.sample(1600, december)).toBe(1600);
		// A reboot resets the counter: all of the new value is new.
		boot = "boot-2";
		expect(await restarted.sample(200, december)).toBe(1800);
		// A counter lower than before (rules recreated) is a reset too.
		expect(await restarted.sample(50, december)).toBe(1850);
		// A new month starts at 0.
		const january = new Date("2027-01-01T00:00:01Z");
		expect(monthKey(january)).toBe("2027-01");
		expect(await restarted.total(january)).toBe(0);
		expect(await restarted.sample(150, january)).toBe(100);
	});

	test("CPU seconds of the last 24 hours", () => {
		const window = new CpuWindow();
		const start = Date.parse("2026-12-08T00:00:00Z");
		const hour = 3_600_000;
		expect(window.sample(0, start)).toBe(0);
		expect(window.sample(2_000_000, start + hour)).toBe(2);
		expect(window.sample(5_000_000, start + 2 * hour)).toBe(5);
		// 25 hours later the first hour has left the window.
		expect(window.sample(6_000_000, start + 25 * hour)).toBe(4);
		// A reset (reboot) counts the new value whole; hour 2 left the window.
		expect(window.sample(1_000_000, start + 26 * hour)).toBe(2);
	});
});
