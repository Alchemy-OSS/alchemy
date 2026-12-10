/**
 * Pure builders of what a Ryu node's agent runs on the host for its
 * workload: container names and `docker run` arguments, the env file,
 * the systemd slice that caps CPU and memory, and the tc and iptables
 * commands that cap and count the workload's egress. Used by
 * ./node-host.ts; tested without a host.
 *
 * Enforcement (Infra's abuse caps for trial nodes):
 * - CPU and memory: every workload container runs in one systemd slice
 *   (`--cgroup-parent`), the cgroup v2 way Kubernetes caps a pod as a
 *   whole: `CPUQuota` (a share of all the VM's CPUs), `MemoryMax` and no
 *   swap. The sidecars share the workload's caps instead of adding to them.
 * - Egress rate: packets forwarded from the workload bridge are marked
 *   (iptables mangle) and an HTB class on the uplink shapes the marked
 *   traffic (tc `fw` filter). Shaping queues instead of dropping, so TCP
 *   slows down smoothly; the host's own traffic (the agent) is not shaped.
 * - Monthly egress volume: a counting rule on the forwarded traffic of the
 *   bridge (iptables filter, jumped from DOCKER-USER); the agent adds the
 *   counter to a monthly total it keeps on disk, and at the cap inserts a
 *   DROP rule in front of it until the month ends (UTC).
 */
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import {
	NODE_ENV_NAME_PATTERN,
	NODE_WORKLOAD_BRIDGE,
	NODE_WORKLOAD_HOSTNAME,
	NODE_WORKLOAD_NETWORK,
	NODE_WORKLOAD_SUBNET,
	NODE_WORKLOAD_VOLUME,
	type NodeAgentWorkload,
	type NodeLimits,
} from "@alchemy/shared/nodes";

/** The main container. */
export const WORKLOAD_CONTAINER = "alchemy-workload";
/** Label of every workload container: its config hash (a changed hash is recreated). */
export const HASH_LABEL = "alchemy.node-hash";
/** Label naming the containers this agent manages. */
export const ROLE_LABEL = "alchemy.node-role";
/** The slice every workload container runs in (an underscore: a dash would nest it). */
export const WORKLOAD_SLICE = "alchemy_workload.slice";
export const WORKLOAD_SLICE_UNIT_PATH = `/etc/systemd/system/${WORKLOAD_SLICE}`;
/** Its cgroup v2 directory (CPU usage is read from `cpu.stat` there). */
export const WORKLOAD_CGROUP_DIR = `/sys/fs/cgroup/${WORKLOAD_SLICE}`;
/** Firewall mark of the workload's forwarded packets (the tc filter keys on it). */
export const EGRESS_MARK = "0x4e1";
export const MARK_CHAIN = "ALCHEMY-NODE-MARK";
export const QUOTA_CHAIN = "ALCHEMY-NODE-QUOTA";
/** Comment of the counting rule (the agent reads its byte counter). */
export const COUNT_COMMENT = "alchemy-node-egress";
/** HTB class of the workload's traffic; 1:10 is everything else. */
const SHAPED_CLASS = "1:20";
const DEFAULT_CLASS = "1:10";
/** Rate of the unshaped classes (above any VM's NIC). */
const LINE_RATE = "100gbit";
const LOG_OPTS = ["--log-opt", "max-size=20m", "--log-opt", "max-file=3"];
const MULTI_LINE = /[\r\n\0]/;
const COUNTER_FIELDS = /\s+/;
const CPU_USAGE_LINE = /^usage_usec (\d+)$/m;
const ROUTE_DEV = /\bdev\s+(\S+)/;

/** The container name of a sidecar. */
export const sidecarContainer = (name: string): string =>
	`alchemy-sidecar-${name}`;

/**
 * The `docker volume create` arguments of the workload's data volume: a
 * named volume bound to `dir` on the host, so the data lives where the
 * agent's data dir is (on a Hetzner node, the node's Volume, which outlives
 * the server between a stop and a start). Docker still copies the image's
 * content and owner into the volume while it is empty, as for any named
 * volume.
 */
export function dataVolumeCreateArgs(dir: string): string[] {
	if (!isAbsolute(dir) || MULTI_LINE.test(dir) || dir.includes(",")) {
		throw new Error("The workload data dir must be an absolute path");
	}
	return [
		"volume",
		"create",
		"--driver",
		"local",
		"--opt",
		"type=none",
		"--opt",
		"o=bind",
		"--opt",
		`device=${dir}`,
		NODE_WORKLOAD_VOLUME,
	];
}

/** The `docker network create` arguments of the workload network. */
export function networkCreateArgs(): string[] {
	return [
		"network",
		"create",
		"--driver",
		"bridge",
		"--subnet",
		NODE_WORKLOAD_SUBNET,
		"-o",
		`com.docker.network.bridge.name=${NODE_WORKLOAD_BRIDGE}`,
		// The sidecars reach the workload by name (`http://workload:<port>`).
		"-o",
		"com.docker.network.bridge.enable_icc=true",
		NODE_WORKLOAD_NETWORK,
	];
}

/**
 * The env file Docker reads (`NAME=value` lines). The control plane only
 * sends one-line values; anything else is refused here too.
 */
export function envFileContent(env: Readonly<Record<string, string>>): string {
	const lines: string[] = [];
	for (const [name, value] of Object.entries(env)) {
		if (!NODE_ENV_NAME_PATTERN.test(name) || MULTI_LINE.test(value)) {
			throw new Error(`Refusing workload env ${name}: not a one-line value`);
		}
		lines.push(`${name}=${value}`);
	}
	return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

/** One container of the workload, ready to run. */
export interface ContainerRun {
	/** `docker run` options (the host adds `--env-file`). */
	args: string[];
	/** The image and its arguments, after the options. */
	command: string[];
	/**
	 * A root-only host directory the container reads its config from: the
	 * host replaces its content with these files before the run.
	 */
	config?: { dir: string; files: Readonly<Record<string, string>> };
	/** A root-only host directory the container keeps its own data in (created when missing). */
	dataDir?: string;
	env: Readonly<Record<string, string>>;
	hash: string;
	name: string;
}

export const hashOf = (value: unknown): string =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Arguments every container of a node shares (the workload, its sidecars, the HTTPS front). */
export function commonArgs(name: string, role: string, hash: string): string[] {
	return [
		"run",
		"--detach",
		"--name",
		name,
		"--network",
		NODE_WORKLOAD_NETWORK,
		"--restart",
		"always",
		"--cgroup-parent",
		WORKLOAD_SLICE,
		"--security-opt",
		"no-new-privileges",
		"--cap-drop",
		"NET_RAW",
		"--pids-limit",
		"4096",
		"--label",
		`${ROLE_LABEL}=${role}`,
		"--label",
		`${HASH_LABEL}=${hash}`,
		...LOG_OPTS,
	];
}

/**
 * The main container: named `workload` on the workload network, its data
 * on the Docker volume (kept across stop, start, reboot and image
 * changes), its port published only for the protocols the control plane
 * lists. The env file path is filled in by the host (`--env-file`).
 */
export function workloadRun(workload: NodeAgentWorkload): ContainerRun {
	const hash = hashOf({
		dataPath: workload.dataPath,
		env: workload.env,
		image: workload.image,
		port: workload.port,
		publish: workload.publish,
	});
	const publish = workload.publish.flatMap((protocol) => [
		"--publish",
		`${workload.port}:${workload.port}/${protocol}`,
	]);
	return {
		args: [
			...commonArgs(WORKLOAD_CONTAINER, "workload", hash),
			"--hostname",
			NODE_WORKLOAD_HOSTNAME,
			"--network-alias",
			NODE_WORKLOAD_HOSTNAME,
			"--volume",
			`${NODE_WORKLOAD_VOLUME}:${workload.dataPath}`,
			...publish,
		],
		command: [workload.image],
		env: workload.env,
		hash,
		name: WORKLOAD_CONTAINER,
	};
}

/** A sidecar: no data, no published port; its args follow the image. */
export function sidecarRuns(workload: NodeAgentWorkload): ContainerRun[] {
	return workload.sidecars.map((sidecar) => {
		const name = sidecarContainer(sidecar.name);
		const hash = hashOf(sidecar);
		return {
			args: [...commonArgs(name, "sidecar", hash)],
			command: [sidecar.image, ...sidecar.args],
			env: sidecar.env,
			hash,
			name,
		};
	});
}

/** The slice unit file (its caps are set with `systemctl set-property`). */
export const SLICE_UNIT = `[Unit]
Description=Alchemy node workload (CPU and memory caps of every workload container)
Before=slices.target

[Slice]
`;

/** `systemctl set-property` arguments of the caps (`CPUQuota` is per CPU, so times the CPU count). */
export function slicePropertyArgs(limits: NodeLimits, cpus: number): string[] {
	const quota = Math.max(1, Math.round(limits.cpuPercent * Math.max(1, cpus)));
	return [
		"set-property",
		WORKLOAD_SLICE,
		`CPUQuota=${quota}%`,
		`MemoryMax=${limits.memoryMb}M`,
		"MemorySwapMax=0",
	];
}

/** tc commands that shape the marked traffic on the uplink `dev` to `mbps`. */
export function tcCommands(dev: string, mbps: number): string[][] {
	const tc = (...args: string[]) => ["tc", ...args];
	return [
		tc(
			"qdisc",
			"replace",
			"dev",
			dev,
			"root",
			"handle",
			"1:",
			"htb",
			"default",
			"10"
		),
		tc(
			"class",
			"replace",
			"dev",
			dev,
			"parent",
			"1:",
			"classid",
			"1:1",
			"htb",
			"rate",
			LINE_RATE
		),
		tc(
			"class",
			"replace",
			"dev",
			dev,
			"parent",
			"1:1",
			"classid",
			DEFAULT_CLASS,
			"htb",
			"rate",
			LINE_RATE
		),
		tc(
			"class",
			"replace",
			"dev",
			dev,
			"parent",
			"1:1",
			"classid",
			SHAPED_CLASS,
			"htb",
			"rate",
			`${mbps}mbit`,
			"ceil",
			`${mbps}mbit`
		),
		tc(
			"filter",
			"replace",
			"dev",
			dev,
			"parent",
			"1:",
			"protocol",
			"ip",
			"prio",
			"1",
			"handle",
			EGRESS_MARK,
			"fw",
			"flowid",
			SHAPED_CLASS
		),
	];
}

/** One iptables rule: its table, chain and match and target arguments. */
export interface IptablesRule {
	chain: string;
	spec: string[];
	table: "filter" | "mangle";
}

const fromBridge = [
	"-i",
	NODE_WORKLOAD_BRIDGE,
	"!",
	"-o",
	NODE_WORKLOAD_BRIDGE,
];

/** The jump to the mark chain from the forwarded traffic of the bridge. */
export const markJump: IptablesRule = {
	chain: "FORWARD",
	spec: ["-i", NODE_WORKLOAD_BRIDGE, "-j", MARK_CHAIN],
	table: "mangle",
};
export const markRule: IptablesRule = {
	chain: MARK_CHAIN,
	spec: ["-j", "MARK", "--set-xmark", `${EGRESS_MARK}/0xffffffff`],
	table: "mangle",
};
export const quotaJump: IptablesRule = {
	chain: "DOCKER-USER",
	spec: ["-i", NODE_WORKLOAD_BRIDGE, "-j", QUOTA_CHAIN],
	table: "filter",
};
/** Counts every packet the workload sends off its bridge (no target: it only counts). */
export const countRule: IptablesRule = {
	chain: QUOTA_CHAIN,
	spec: [...fromBridge, "-m", "comment", "--comment", COUNT_COMMENT],
	table: "filter",
};
/** The cut at the monthly cap, inserted before the counter. */
export const cutRule: IptablesRule = {
	chain: QUOTA_CHAIN,
	spec: [...fromBridge, "-j", "DROP"],
	table: "filter",
};

/** `iptables -w -t <table> <op> <chain> [position] <spec>`. */
export function iptablesArgs(
	op: "-A" | "-C" | "-D" | "-I",
	rule: IptablesRule,
	position?: number
): string[] {
	return [
		"iptables",
		"-w",
		"-t",
		rule.table,
		op,
		rule.chain,
		...(position === undefined ? [] : [String(position)]),
		...rule.spec,
	];
}

/** The bytes of the counting rule in `iptables -nvx -L ALCHEMY-NODE-QUOTA` output. */
export function parseCounterBytes(listing: string): number | null {
	for (const line of listing.split("\n")) {
		if (!line.includes(COUNT_COMMENT)) {
			continue;
		}
		const [, bytes] = line.trim().split(COUNTER_FIELDS);
		const value = Number(bytes);
		return Number.isFinite(value) ? value : null;
	}
	return null;
}

/** `usage_usec` of a cgroup's `cpu.stat`. */
export function parseCpuUsageUsec(stat: string): number | null {
	const match = CPU_USAGE_LINE.exec(stat);
	return match?.[1] ? Number(match[1]) : null;
}

/** The uplink of `ip -o -4 route show to default` (`default via ... dev eth0 ...`). */
export function parseDefaultDev(routes: string): string | null {
	const match = ROUTE_DEV.exec(routes);
	return match?.[1] ?? null;
}
