import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import {
	NODE_WORKLOAD_BRIDGE,
	NODE_WORKLOAD_NETWORK,
	NODE_WORKLOAD_VOLUME,
	type NodeLimits,
} from "@alchemy/shared/nodes";

import { createLogger } from "../log";
import { type ExecOptions, type ExecResult, exec } from "../util";
import type { HttpsDirs } from "./https-front";
import {
	type ContainerRun,
	countRule,
	cutRule,
	dataVolumeCreateArgs,
	envFileContent,
	HASH_LABEL,
	type IptablesRule,
	iptablesArgs,
	MARK_CHAIN,
	markJump,
	markRule,
	networkCreateArgs,
	parseCounterBytes,
	parseCpuUsageUsec,
	parseDefaultDev,
	QUOTA_CHAIN,
	quotaJump,
	ROLE_LABEL,
	SLICE_UNIT,
	slicePropertyArgs,
	tcCommands,
	WORKLOAD_CGROUP_DIR,
	WORKLOAD_SLICE,
	WORKLOAD_SLICE_UNIT_PATH,
} from "./workload-args";

const log = createLogger("node:host");

/** Runs a command without a shell (./util.ts `exec`; tests record and answer). */
export type Run = (cmd: string[], options?: ExecOptions) => Promise<ExecResult>;

/** The egress policy unit (packages/infra egress-policy.ts) the workload bridge must be under. */
const EGRESS_UNIT = "alchemy-egress.service";
const EGRESS_CHAIN = "ALCHEMY-EGRESS";
/** Timeout of a `docker pull` (big images on a small VM). */
const PULL_TIMEOUT_MS = 15 * 60_000;
const COMMAND_TIMEOUT_MS = 60_000;
/** A file of a container's config directory: a plain name, no path. */
const CONFIG_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface ContainerStatus {
	/** The config hash label it was created with. */
	hash: string | null;
	/** Its address on the workload network (the health probe's target). */
	ip: string | null;
	restarts: number;
	running: boolean;
}

export interface NodeHostOptions {
	/** Root of the cgroup v2 tree (tests point it at a temp dir). */
	cgroupDir?: string;
	/** CPUs of the VM (default: the host's). */
	cpus?: number;
	/** Root-only directory for env files, deleted right after `docker run` (tmpfs). */
	envDir: string;
	/** Root-only directory of the HTTPS front's config, certificate and key (under the agent's state dir). */
	httpsConfigDir: string;
	/** The HTTPS front's own storage (under the agent's data dir, so it outlives a new server). */
	httpsDataDir: string;
	run?: Run;
	/** Where the slice unit is written (tests point it at a temp dir). */
	sliceUnitPath?: string;
	/** Host directory of the workload's data volume (under the agent's data dir). */
	workloadDataDir: string;
}

/**
 * The host side of a Ryu node's workload: Docker, the slice, tc and
 * iptables (./workload-args.ts says what each does and why). Every method
 * is idempotent; a failed command throws with its stderr (no env value is
 * ever on a command line: env goes through a root-only file).
 */
export class NodeHost {
	private readonly options: NodeHostOptions;
	private readonly run: Run;

	constructor(options: NodeHostOptions) {
		this.options = options;
		this.run = options.run ?? exec;
	}

	private async must(
		cmd: string[],
		timeoutMs = COMMAND_TIMEOUT_MS
	): Promise<string> {
		const result = await this.run(cmd, { timeoutMs });
		if (result.code !== 0 || result.timedOut) {
			const reason = result.timedOut ? "timed out" : result.stderr.trim();
			throw new Error(
				`${cmd.slice(0, 3).join(" ")} failed: ${reason.slice(0, 300)}`
			);
		}
		return result.stdout;
	}

	private async ok(cmd: string[]): Promise<boolean> {
		const result = await this.run(cmd, { timeoutMs: COMMAND_TIMEOUT_MS });
		return result.code === 0 && !result.timedOut;
	}

	/** `docker pull` by digest; the error text on failure. */
	async pull(image: string): Promise<string | null> {
		const result = await this.run(["docker", "pull", "--quiet", image], {
			timeoutMs: PULL_TIMEOUT_MS,
		});
		if (result.code === 0 && !result.timedOut) {
			return null;
		}
		return (
			result.timedOut ? "docker pull timed out" : result.stderr.trim()
		).slice(0, 400);
	}

	/**
	 * The workload network, and the egress policy on its bridge: the
	 * policy unit runs again when its jump is missing, and the workload
	 * does not start without it (false).
	 */
	async ensureNetwork(): Promise<boolean> {
		if (
			!(await this.ok(["docker", "network", "inspect", NODE_WORKLOAD_NETWORK]))
		) {
			await this.must(["docker", ...networkCreateArgs()]);
		}
		const policy = iptablesArgs("-C", {
			chain: "DOCKER-USER",
			spec: ["-i", NODE_WORKLOAD_BRIDGE, "-j", EGRESS_CHAIN],
			table: "filter",
		});
		if (await this.ok(policy)) {
			return true;
		}
		await this.run(["systemctl", "restart", EGRESS_UNIT], {
			timeoutMs: COMMAND_TIMEOUT_MS,
		});
		return await this.ok(policy);
	}

	/**
	 * The workload's data volume, bound to the workload data dir. A new
	 * server of a node whose disk was kept (a Hetzner start) finds the data
	 * where the previous one left it.
	 */
	async ensureDataVolume(): Promise<void> {
		if (await this.ok(["docker", "volume", "inspect", NODE_WORKLOAD_VOLUME])) {
			return;
		}
		await mkdir(this.options.workloadDataDir, { mode: 0o755, recursive: true });
		await this.must([
			"docker",
			...dataVolumeCreateArgs(this.options.workloadDataDir),
		]);
	}

	private async ensureRule(
		rule: IptablesRule,
		position?: number
	): Promise<void> {
		if (!(await this.ok(iptablesArgs("-C", rule)))) {
			await this.must(
				position === undefined
					? iptablesArgs("-A", rule)
					: iptablesArgs("-I", rule, position)
			);
		}
	}

	private async ensureChain(
		table: "filter" | "mangle",
		chain: string
	): Promise<void> {
		if (!(await this.ok(["iptables", "-w", "-t", table, "-n", "-L", chain]))) {
			await this.must(["iptables", "-w", "-t", table, "-N", chain]);
		}
	}

	/** CPU and memory caps on the slice (live, and kept across reboots by systemd). */
	async applySlice(limits: NodeLimits): Promise<void> {
		const path = this.options.sliceUnitPath ?? WORKLOAD_SLICE_UNIT_PATH;
		const current = await readFile(path, "utf8").catch(() => null);
		if (current !== SLICE_UNIT) {
			await writeFile(path, SLICE_UNIT, { mode: 0o644 });
			await this.must(["systemctl", "daemon-reload"]);
		}
		await this.must(["systemctl", "start", WORKLOAD_SLICE]);
		await this.must([
			"systemctl",
			...slicePropertyArgs(limits, this.options.cpus ?? cpus().length),
		]);
	}

	/** The egress rate cap (tc on the uplink) and the mark and counting rules. */
	async applyEgress(limits: NodeLimits): Promise<void> {
		const routes = await this.must([
			"ip",
			"-o",
			"-4",
			"route",
			"show",
			"to",
			"default",
		]);
		const dev = parseDefaultDev(routes);
		if (!dev) {
			throw new Error("No default route: the egress cap has no uplink");
		}
		for (const command of tcCommands(dev, limits.egressMbps)) {
			await this.must(command);
		}
		await this.ensureChain("mangle", MARK_CHAIN);
		await this.ensureRule(markRule);
		await this.ensureRule(markJump, 1);
		await this.ensureChain("filter", QUOTA_CHAIN);
		await this.ensureRule(countRule);
		await this.ensureRule(quotaJump, 1);
	}

	/** Insert or remove the monthly cut (a DROP before the counter). */
	async setEgressCut(cut: boolean): Promise<void> {
		const present = await this.ok(iptablesArgs("-C", cutRule));
		if (cut && !present) {
			await this.must(iptablesArgs("-I", cutRule, 1));
			log.warn("monthly egress cap reached: workload egress cut");
		}
		if (!cut && present) {
			await this.must(iptablesArgs("-D", cutRule));
			log.info("workload egress restored");
		}
	}

	/** Bytes the counting rule has seen since it was created (null without it). */
	async egressCounterBytes(): Promise<number | null> {
		const result = await this.run(
			["iptables", "-w", "-t", "filter", "-n", "-v", "-x", "-L", QUOTA_CHAIN],
			{ timeoutMs: COMMAND_TIMEOUT_MS }
		);
		return result.code === 0 ? parseCounterBytes(result.stdout) : null;
	}

	/** CPU time of every workload container together, in microseconds. */
	async cpuUsageUsec(): Promise<number | null> {
		const dir = this.options.cgroupDir ?? WORKLOAD_CGROUP_DIR;
		const stat = await readFile(join(dir, "cpu.stat"), "utf8").catch(
			() => null
		);
		return stat === null ? null : parseCpuUsageUsec(stat);
	}

	/** State of one workload container; null when it does not exist. */
	async status(name: string): Promise<ContainerStatus | null> {
		const format = `{{.State.Running}}|{{.RestartCount}}|{{index .Config.Labels "${HASH_LABEL}"}}|{{with index .NetworkSettings.Networks "${NODE_WORKLOAD_NETWORK}"}}{{.IPAddress}}{{end}}`;
		const result = await this.run(
			["docker", "inspect", "--format", format, name],
			{
				timeoutMs: COMMAND_TIMEOUT_MS,
			}
		);
		if (result.code !== 0) {
			return null;
		}
		const [running, restarts, hash, ip] = result.stdout.trim().split("|");
		return {
			hash: hash && hash !== "<no value>" ? hash : null,
			ip: ip || null,
			restarts: Number(restarts) || 0,
			running: running === "true",
		};
	}

	/** Names of every container this agent manages. */
	async managed(): Promise<string[]> {
		const out = await this.must([
			"docker",
			"ps",
			"--all",
			"--filter",
			`label=${ROLE_LABEL}`,
			"--format",
			"{{.Names}}",
		]);
		return out
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
	}

	async remove(name: string): Promise<void> {
		await this.run(["docker", "rm", "--force", name], {
			timeoutMs: COMMAND_TIMEOUT_MS,
		});
	}

	/** Where the HTTPS front's files live on this host. */
	get httpsDirs(): HttpsDirs {
		return {
			config: this.options.httpsConfigDir,
			data: this.options.httpsDataDir,
		};
	}

	/** Delete the HTTPS front's config directory (its certificate key with it). */
	async clearHttpsConfig(): Promise<void> {
		await rm(this.options.httpsConfigDir, { force: true, recursive: true });
	}

	/**
	 * Replace the content of a container's config directory: root-only, and
	 * nothing of the previous config (an older key) is left in it.
	 */
	private async writeConfig(
		config: NonNullable<ContainerRun["config"]>
	): Promise<void> {
		for (const name of Object.keys(config.files)) {
			if (!CONFIG_FILE_NAME.test(name)) {
				throw new Error(`Refusing config file ${name}: not a plain file name`);
			}
		}
		await rm(config.dir, { force: true, recursive: true });
		await mkdir(config.dir, { mode: 0o700, recursive: true });
		await chmod(config.dir, 0o700);
		for (const [name, content] of Object.entries(config.files)) {
			await writeFile(join(config.dir, name), content, { mode: 0o600 });
		}
	}

	/**
	 * Create and start a container; its env goes through a root-only file
	 * deleted right after, its config directory is rewritten first.
	 */
	async start(container: ContainerRun): Promise<void> {
		await this.remove(container.name);
		if (container.config) {
			await this.writeConfig(container.config);
		}
		if (container.dataDir) {
			await mkdir(container.dataDir, { mode: 0o700, recursive: true });
		}
		await mkdir(this.options.envDir, { mode: 0o700, recursive: true });
		const file = join(
			this.options.envDir,
			`${container.name}-${randomBytes(6).toString("hex")}.env`
		);
		await writeFile(file, envFileContent(container.env), { mode: 0o600 });
		try {
			await this.must([
				"docker",
				...container.args,
				"--env-file",
				file,
				...container.command,
			]);
		} finally {
			await rm(file, { force: true });
		}
	}
}
