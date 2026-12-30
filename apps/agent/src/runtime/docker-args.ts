/**
 * The game container's `docker run` arguments (v3 H2 sandbox), the game
 * network's create arguments and the parsers of docker's text output.
 * Pure; used by ./docker.ts.
 */
import { createHash } from "node:crypto";
import type { ContainerSettings } from "@alchemy/shared/container-settings";
import { DEFAULT_STOP_TIMEOUT_SECONDS } from "@alchemy/shared/games";
import type { GameRuntimeConfig, RuntimePort } from "@alchemy/shared/protocol";
import {
	GAME_NETWORK_BRIDGE_INTERFACE,
	GAME_NETWORK_NAME,
	GAME_NETWORK_SUBNET,
} from "@alchemy/shared/protocol";
import { customerImageArgs } from "./customer-image";
import { expandEnv } from "./env";
import { extraMountVolumes, stopTimeoutSecondsOf } from "./mounts";
import type { RuntimeUsage } from "./types";
import { ZERO_USAGE } from "./types";

export const CONTAINER_NAME = "alchemy-game";
export const HASH_LABEL = "alchemy.config-hash";
const SIZE_PATTERN = /^([\d.]+)\s*([KMGTP]?i?B)$/i;
const SIZE_UNITS: Record<string, number> = {
	b: 1,
	gb: 1e9,
	gib: 1024 ** 3,
	kb: 1e3,
	kib: 1024,
	mb: 1e6,
	mib: 1024 ** 2,
	tb: 1e12,
	tib: 1024 ** 4,
};

/** Parse docker's human sizes ("512MiB", "1.5GB"). */
export function parseDockerSize(text: string): number {
	const match = SIZE_PATTERN.exec(text.trim());
	if (!(match?.[1] && match[2])) {
		return 0;
	}
	return Math.round(
		Number(match[1]) * (SIZE_UNITS[match[2].toLowerCase()] ?? 1)
	);
}

/** Parse one `docker stats --format '{{json .}}'` line. */
export function parseDockerStats(line: string): RuntimeUsage {
	try {
		const data = JSON.parse(line) as { CPUPerc?: string; MemUsage?: string };
		const cpuPercent = Number.parseFloat(
			(data.CPUPerc ?? "0").replace("%", "")
		);
		const [used = "0B", limit = "0B"] = (data.MemUsage ?? "").split("/");
		return {
			cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0,
			memoryBytes: parseDockerSize(used),
			memoryLimitBytes: parseDockerSize(limit),
		};
	} catch {
		return ZERO_USAGE;
	}
}

/** Non-public ports are only reachable from the VM itself (v3 H2). */
const LOOPBACK = "127.0.0.1";
/** Fixed sandbox limits applied to every game container (v3 H2). */
export const CONTAINER_ULIMITS = ["nofile=65536:65536", "nproc=4096"] as const;
export const CONTAINER_TMPFS = "/tmp:rw,nosuid,nodev,size=512m";

/** `--publish` value of a port: public ports on every address, others on loopback. */
export function publishArg(port: RuntimePort): string {
	const mapping = `${port.port}:${port.port}/${port.protocol}`;
	return port.public ? mapping : `${LOOPBACK}:${mapping}`;
}

/**
 * Sandbox flags of the game container (v3 H2): no capabilities beyond
 * `capAdd`, no privilege gain through setuid binaries, bounded pids and
 * file descriptors, a private `/tmp`, and the isolated game network.
 */
export function hardeningArgs(container: ContainerSettings): string[] {
	const args = ["--cap-drop", "ALL"];
	for (const capability of container.capAdd) {
		args.push("--cap-add", capability);
	}
	args.push(
		"--security-opt",
		"no-new-privileges:true",
		"--pids-limit",
		String(container.pidsLimit)
	);
	for (const ulimit of CONTAINER_ULIMITS) {
		args.push("--ulimit", ulimit);
	}
	args.push("--tmpfs", CONTAINER_TMPFS, "--network", GAME_NETWORK_NAME);
	return args;
}

/**
 * Hash of everything that requires recreating the container. The command,
 * the extra mounts, a stop grace other than the default and the flags of a
 * customer's image are only part of it when set, so containers of games
 * without them keep their hash.
 */
export function configHash(config: GameRuntimeConfig, dataDir: string): string {
	const env = Object.entries(expandEnv(config)).sort(([a], [b]) =>
		a.localeCompare(b)
	);
	const extraMounts = extraMountVolumes(config, dataDir);
	const stopTimeout = stopTimeoutSecondsOf(config);
	const customer = customerImageArgs(config);
	return createHash("sha256")
		.update(
			JSON.stringify({
				command: config.command,
				cpu: config.cpuLimit,
				customer: customer.length > 0 ? customer : undefined,
				dataDir,
				env,
				extraMounts: extraMounts.length > 0 ? extraMounts : undefined,
				// Every sandbox flag, so containers created before (or with
				// other) hardening settings are recreated on their next start.
				hardening: hardeningArgs(config.container),
				image: config.image,
				memory: config.memoryLimitMb,
				mount: config.dataMountPath,
				publish: config.ports.map(publishArg),
				stopTimeout:
					stopTimeout === DEFAULT_STOP_TIMEOUT_SECONDS
						? undefined
						: stopTimeout,
			})
		)
		.digest("hex")
		.slice(0, 32);
}

/**
 * The full `docker run` argument list for the game container. Throws
 * `invalid_params` when an extra mount or a customer's image of the config
 * is not safe.
 */
export function buildRunArgs(
	config: GameRuntimeConfig,
	options: { dataDir: string; hash: string }
): string[] {
	const args = [
		"run",
		"--detach",
		"--name",
		CONTAINER_NAME,
		"--label",
		`${HASH_LABEL}=${options.hash}`,
		"--label",
		"alchemy.managed=true",
		"--interactive",
		"--restart",
		"no",
		"--stop-timeout",
		String(stopTimeoutSecondsOf(config)),
		"--log-driver",
		"json-file",
		"--log-opt",
		"max-size=20m",
		"--log-opt",
		"max-file=3",
		...hardeningArgs(config.container),
		...customerImageArgs(config),
		"--volume",
		`${options.dataDir}:${config.dataMountPath}`,
	];
	// More bind mounts from inside the data directory (checked again here).
	for (const volume of extraMountVolumes(config, options.dataDir)) {
		args.push("--volume", volume);
	}
	// Publish ports instead of host networking: replies to a Floating IP
	// must come from the address players dialed, which docker-proxy/NAT
	// guarantees but host-networked UDP servers do not.
	for (const port of config.ports) {
		args.push("--publish", publishArg(port));
	}
	if (config.memoryLimitMb > 0) {
		args.push(
			"--memory",
			`${config.memoryLimitMb}m`,
			"--memory-swap",
			`${config.memoryLimitMb}m`
		);
	}
	if (config.cpuLimit > 0) {
		args.push("--cpus", String(config.cpuLimit));
	}
	for (const [key, value] of Object.entries(expandEnv(config))) {
		args.push("--env", `${key}=${value}`);
	}
	args.push(config.image, ...(config.command ?? []));
	return args;
}

/** `docker stop` arguments with the game's stop grace in seconds. */
export function dockerStopArgs(graceSeconds: number): string[] {
	return ["stop", "-t", String(graceSeconds), CONTAINER_NAME];
}

/**
 * `docker network create` arguments of the game network (ICC disabled).
 * Identical to what the VM's `alchemy-egress` service creates, so the
 * network is the same whichever of the two creates it first.
 */
export const NETWORK_CREATE_ARGS = [
	"network",
	"create",
	"--driver",
	"bridge",
	"--subnet",
	GAME_NETWORK_SUBNET,
	"--opt",
	"com.docker.network.bridge.enable_icc=false",
	"--opt",
	`com.docker.network.bridge.name=${GAME_NETWORK_BRIDGE_INTERFACE}`,
	"--label",
	"alchemy.managed=true",
	GAME_NETWORK_NAME,
] as const;
