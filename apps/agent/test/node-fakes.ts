import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { NodeAgentHttps } from "@alchemy/shared/node-https";
import type { NodeAgentWorkload } from "@alchemy/shared/nodes";

import type { Run } from "../src/node/node-host";
import { HASH_LABEL, ROLE_LABEL } from "../src/node/workload-args";
import type { ExecResult } from "../src/util";

/**
 * A Ryu node's host faked at the command line: `FakeHostCommands.run`
 * answers the docker, iptables, tc, ip and systemctl commands NodeHost
 * runs the way the real tools do, from in-memory state, and records each
 * one. `docker run` reads the env file it is given (so a test can check
 * what Docker would get, and that no value is on a command line).
 */

export const SECRET_ENV = "bootstrap-value-not-real-0001";
export const SIDECAR_SECRET = "tunnel-value-not-real-0002";

export const pinned = (repo: string, hex: string) =>
	`ghcr.io/example/${repo}@sha256:${hex.repeat(64 / hex.length)}`;

export const WORKLOAD_IMAGE = pinned("ryu-core", "a");
export const SIDECAR_IMAGE = pinned("cloudflared", "c");
export const PROXY_IMAGE = pinned("caddy", "e");

/** The directories a test's NodeHost keeps under its temp dir. */
export const testHostDirs = (dir: string) => ({
	cgroupDir: join(dir, "cgroup"),
	cpus: 2,
	envDir: join(dir, "env"),
	httpsConfigDir: join(dir, "state", "https"),
	httpsDataDir: join(dir, "data", "https"),
	sliceUnitPath: join(dir, "alchemy_workload.slice"),
	workloadDataDir: join(dir, "data", "workload"),
});

/** A node's HTTPS front as the control plane sends it (`acme`, no CA, no email). */
export function testAgentHttps(
	overrides: Partial<NodeAgentHttps> = {}
): NodeAgentHttps {
	return {
		acmeCa: null,
		acmeEmail: null,
		certPem: null,
		host: "6753a1b2c3d4e5f601234567.node.example.com",
		image: PROXY_IMAGE,
		keyPem: null,
		tls: "acme",
		...overrides,
	};
}

/** A Ryu-like workload as the control plane sends it. */
export function testAgentWorkload(
	overrides: Partial<NodeAgentWorkload> = {}
): NodeAgentWorkload {
	return {
		dataPath: "/var/lib/ryu",
		env: { RYU_BOOTSTRAP_KEY: SECRET_ENV, RYU_NODE_NAME: "trial-1" },
		generation: 1,
		healthPath: "/healthz",
		https: null,
		image: WORKLOAD_IMAGE,
		limits: {
			cpuPercent: 50,
			egressGbPerMonth: 100,
			egressMbps: 20,
			memoryMb: 1024,
		},
		port: 7980,
		publish: [],
		sidecars: [
			{
				args: ["tunnel", "--no-autoupdate", "run"],
				env: { TUNNEL_TOKEN: SIDECAR_SECRET },
				image: SIDECAR_IMAGE,
				name: "tunnel",
			},
		],
		...overrides,
	};
}

interface FakeContainer {
	envFile: string;
	hash: string;
	image: string;
	ip: string;
	restarts: number;
	role: string;
	running: boolean;
}

const ok = (stdout = ""): ExecResult => ({
	code: 0,
	stderr: "",
	stdout,
	timedOut: false,
});
const fail = (stderr: string): ExecResult => ({
	code: 1,
	stderr,
	stdout: "",
	timedOut: false,
});

const DIGITS = /^\d+$/;

const after = (cmd: readonly string[], flag: string): string | undefined => {
	const index = cmd.indexOf(flag);
	return index >= 0 ? cmd[index + 1] : undefined;
};

export class FakeHostCommands {
	readonly commands: string[][] = [];
	readonly containers = new Map<string, FakeContainer>();
	readonly rules = new Set<string>();
	readonly chains = new Set<string>();
	readonly pulled: string[] = [];
	/** Images whose pull fails, with the registry's error text. */
	readonly pullFailures = new Map<string, string>();
	network = false;
	/** The bind device of the workload's data volume, once created. */
	dataVolumeDevice: string | null = null;
	/** Whether the egress policy unit puts its jump on the bridge when restarted. */
	egressPolicyWorks = true;
	/** Bytes the counting rule reports. */
	counterBytes = 0;
	private nextIp = 2;

	/** Each recorded command as one line. */
	lines(): string[] {
		return this.commands.map((cmd) => cmd.join(" "));
	}

	run: Run = async (cmd) => {
		this.commands.push([...cmd]);
		const [tool, ...rest] = cmd;
		switch (tool) {
			case "docker":
				return await this.docker(rest);
			case "iptables":
				return this.iptables(rest);
			case "ip":
				return ok("default via 10.0.0.1 dev eth0 proto dhcp src 10.0.0.4\n");
			case "systemctl":
				if (rest[0] === "restart" && this.egressPolicyWorks) {
					this.rules.add(
						"filter DOCKER-USER -i alchemynode0 -j ALCHEMY-EGRESS"
					);
				}
				return ok();
			case "tc":
				return ok();
			default:
				return fail(`unknown command ${tool}`);
		}
	};

	private iptables(args: string[]): ExecResult {
		const table = after(args, "-t") ?? "filter";
		const opIndex = args.findIndex((arg) =>
			["-A", "-C", "-D", "-I", "-N", "-L"].includes(arg)
		);
		const op = args[opIndex];
		const chain = args[opIndex + 1] ?? "";
		if (op === "-L") {
			if (!this.chains.has(`${table} ${chain}`)) {
				return fail("No chain/target/match by that name.");
			}
			return args.includes("-v")
				? ok(
						`Chain ${chain} (1 references)\n    pkts      bytes target     prot opt in     out     source               destination\n      10 ${this.counterBytes}            all  --  alchemynode0 !alchemynode0  0.0.0.0/0            0.0.0.0/0            /* alchemy-node-egress */\n`
					)
				: ok();
		}
		if (op === "-N") {
			this.chains.add(`${table} ${chain}`);
			return ok();
		}
		const specStart =
			op === "-I" && DIGITS.test(args[opIndex + 2] ?? "") ? 3 : 2;
		const key = `${table} ${chain} ${args.slice(opIndex + specStart).join(" ")}`;
		if (op === "-C") {
			return this.rules.has(key) ? ok() : fail("Bad rule");
		}
		if (op === "-D") {
			return this.rules.delete(key) ? ok() : fail("Bad rule");
		}
		this.rules.add(key);
		return ok();
	}

	private async docker(args: string[]): Promise<ExecResult> {
		const [sub] = args;
		if (sub === "network") {
			if (args[1] === "inspect") {
				return this.network ? ok("[]") : fail("network not found");
			}
			this.network = true;
			return ok();
		}
		if (sub === "volume") {
			return this.dockerVolume(args);
		}
		if (sub === "pull") {
			const image = args.at(-1) ?? "";
			const failure = this.pullFailures.get(image);
			if (failure) {
				return fail(failure);
			}
			this.pulled.push(image);
			return ok();
		}
		if (sub === "inspect") {
			const container = this.containers.get(args.at(-1) ?? "");
			return container
				? ok(
						`${container.running}|${container.restarts}|${container.hash}|${container.ip}\n`
					)
				: fail("No such object");
		}
		if (sub === "ps") {
			return ok(
				[...this.containers.keys()].map((name) => `${name}\n`).join("")
			);
		}
		if (sub === "rm") {
			this.containers.delete(args.at(-1) ?? "");
			return ok();
		}
		if (sub === "run") {
			return await this.dockerRun(args);
		}
		return fail(`unknown docker ${sub}`);
	}

	private dockerVolume(args: string[]): ExecResult {
		if (args[1] === "inspect") {
			return this.dataVolumeDevice ? ok("[]") : fail("no such volume");
		}
		const device = args.find((arg) => arg.startsWith("device="));
		this.dataVolumeDevice = device?.slice("device=".length) ?? "";
		return ok();
	}

	private async dockerRun(args: string[]): Promise<ExecResult> {
		const name = after(args, "--name") ?? "";
		const envFilePath = after(args, "--env-file") ?? "";
		const labels = args
			.map((arg, index) => (args[index - 1] === "--label" ? arg : null))
			.filter((entry): entry is string => entry !== null);
		const label = (key: string) =>
			labels
				.find((entry) => entry.startsWith(`${key}=`))
				?.slice(key.length + 1);
		const envIndex = args.indexOf("--env-file");
		const envFile = await readFile(envFilePath, "utf8");
		const ip = `172.29.0.${this.nextIp}`;
		this.nextIp += 1;
		this.containers.set(name, {
			envFile,
			hash: label(HASH_LABEL) ?? "",
			image: args[envIndex + 2] ?? "",
			ip,
			restarts: 0,
			role: label(ROLE_LABEL) ?? "",
			running: true,
		});
		return ok("container-id\n");
	}
}
