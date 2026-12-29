/**
 * Images a customer picked for a bring-your-own game (feature
 * "custom-image", `@alchemy/shared/custom-image`): what the agent checks
 * again before it pulls or starts one, and the extra sandbox flags it runs
 * with. The control plane checked the same rules already; a config that
 * breaks one is refused here, never repaired. Used by ./docker.ts.
 */
import { statfs } from "node:fs/promises";
import {
	customDataPathIssue,
	customUserIssue,
	isPinnedCustomImage,
	runsCustomerImage,
} from "@alchemy/shared/custom-image";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { diskUsageFrom } from "../disk";
import { AgentError } from "../errors";
import { createLogger } from "../log";
import { type ExecResult, lastLine } from "../util";
import { pullImage } from "./docker-pull";
import type { ProgressSink } from "./types";

const log = createLogger("runtime:customer-image");

/** Marks a container (and so its image) as a customer's. */
export const CUSTOMER_IMAGE_LABEL = "alchemy.customer-image";

const GIB = 1024 ** 3;

export interface CustomerImageLimits {
	/** How often the free space is read while an image is pulled. */
	checkEveryMs: number;
	/** Largest image on disk, unpacked. */
	maxUnpackedBytes: number;
	/** Free space of Docker's disk that a pull needs to start. */
	minFreeBytes: number;
	/** A pull is stopped when less than this is left. */
	reserveBytes: number;
}

export const CUSTOMER_IMAGE_LIMITS: CustomerImageLimits = {
	checkEveryMs: 1000,
	maxUnpackedBytes: 12 * GIB,
	minFreeBytes: 6 * GIB,
	reserveBytes: 3 * GIB,
};

/** Runs one `docker` command (`DockerDriver.run`). */
export type DockerRun = (args: string[]) => Promise<ExecResult>;

/** Free bytes of the disk with Docker's images, or null when unknown. */
export type FreeBytes = () => Promise<number | null>;

type CustomerConfig = Pick<
	GameRuntimeConfig,
	| "container"
	| "dataMountPath"
	| "extraMounts"
	| "fileOwner"
	| "gameId"
	| "image"
>;

function configIssue(config: CustomerConfig): string | null {
	if (!isPinnedCustomImage(config.image)) {
		return "its address is not a pinned image of Docker Hub, ghcr.io or quay.io";
	}
	if (customUserIssue(config.fileOwner) !== null) {
		return "its user is not allowed";
	}
	if (customDataPathIssue(config.dataMountPath) !== null) {
		return "its data folder is not allowed";
	}
	if (config.container.capAdd.length > 0) {
		return "it asks for extra rights";
	}
	return (config.extraMounts ?? []).length > 0 ? "it asks for mounts" : null;
}

function refuse(reason: string): never {
	throw new AgentError("invalid_params", `Refusing the image: ${reason}`);
}

/**
 * The `docker run` flags a customer's image gets on top of the sandbox of
 * every game: its user (never root), a read-only system, no health check of
 * its own and no pull by `docker run`. Empty for our own images. Throws
 * `invalid_params` for a config that breaks a rule.
 */
export function customerImageArgs(config: CustomerConfig): string[] {
	if (!runsCustomerImage(config)) {
		return [];
	}
	const issue = configIssue(config);
	if (issue) {
		refuse(issue);
	}
	return [
		"--user",
		config.fileOwner,
		"--read-only",
		"--no-healthcheck",
		"--pull",
		"never",
		"--label",
		`${CUSTOMER_IMAGE_LABEL}=true`,
	];
}

interface ImageInfo {
	Architecture?: string;
	Config?: { Volumes?: Record<string, unknown> | null } | null;
	Os?: string;
	Size?: number;
}

/** What `docker image inspect` says of an image, or null when it is absent. */
async function inspectImage(
	run: DockerRun,
	image: string
): Promise<ImageInfo | null> {
	const result = await run([
		"image",
		"inspect",
		"--format",
		"{{json .}}",
		image,
	]);
	if (result.code !== 0) {
		return null;
	}
	try {
		return JSON.parse(result.stdout) as ImageInfo;
	} catch {
		return {};
	}
}

/** Why an image on disk may not run, or null. Unknown values are refused. */
export function imageInfoIssue(
	info: ImageInfo,
	dataMountPath: string,
	maxUnpackedBytes: number
): string | null {
	if (info.Os !== "linux" || info.Architecture !== "amd64") {
		return "it is not made for linux/amd64";
	}
	if (typeof info.Size !== "number" || info.Size > maxUnpackedBytes) {
		return `it is larger than ${Math.floor(maxUnpackedBytes / GIB)} GB on disk`;
	}
	// Docker would put a volume of its own there: outside the read-only
	// system, outside the server's disk limit and lost on every recreate.
	const volumes = Object.keys(info.Config?.Volumes ?? {});
	const foreign = volumes.filter(
		(path) => path !== dataMountPath && path !== "/tmp"
	);
	return foreign.length > 0
		? "it declares a volume other than the data folder"
		: null;
}

/** Free bytes of the disk below Docker's own data folder. */
export function dockerFreeBytes(run: DockerRun): FreeBytes {
	let root: string | null = null;
	return async () => {
		if (root === null) {
			const info = await run(["info", "--format", "{{.DockerRootDir}}"]);
			const path = info.stdout.trim();
			if (info.code !== 0 || !path.startsWith("/")) {
				return null;
			}
			root = path;
		}
		try {
			return diskUsageFrom(await statfs(root)).freeBytes;
		} catch (error) {
			log.warn("could not read the free space of docker's disk", error);
			return null;
		}
	};
}

/** Aborts `signal` once less than the reserve is free, or it is unknown. */
function watchFreeSpace(freeBytes: FreeBytes, limits: CustomerImageLimits) {
	const controller = new AbortController();
	let reading = false;
	const timer = setInterval(async () => {
		if (reading) {
			return;
		}
		reading = true;
		const free = await freeBytes().catch(() => null);
		reading = false;
		if (free === null || free < limits.reserveBytes) {
			controller.abort();
		}
	}, limits.checkEveryMs);
	return { signal: controller.signal, stop: () => clearInterval(timer) };
}

const diskFull = () =>
	new AgentError(
		"disk_full",
		"There is not enough free disk space for this image"
	);

export interface CustomerInstallOptions {
	docker: string;
	freeBytes: FreeBytes;
	limits: CustomerImageLimits;
	onProgress: ProgressSink;
	retryDelaysMs: readonly number[];
	run: DockerRun;
	signal: AbortSignal;
}

async function pullWatched(
	image: string,
	options: CustomerInstallOptions
): Promise<void> {
	const watch = watchFreeSpace(options.freeBytes, options.limits);
	try {
		const outcome = await pullImage(
			options.docker,
			image,
			options.onProgress,
			AbortSignal.any([options.signal, watch.signal]),
			options.retryDelaysMs
		);
		if (outcome.code !== 0) {
			const detail = lastLine(outcome.errors) || `exit ${outcome.code}`;
			throw new AgentError("internal", `docker pull failed: ${detail}`);
		}
	} catch (error) {
		if (watch.signal.aborted && !options.signal.aborted) {
			throw diskFull();
		}
		throw error;
	} finally {
		watch.stop();
	}
}

/**
 * Bring a customer's image onto the machine: refused before a pull when the
 * config breaks a rule or the disk is short, stopped while it is pulled when
 * the disk runs low, and deleted again when what arrived may not run.
 */
export async function installCustomerImage(
	config: CustomerConfig,
	options: CustomerInstallOptions
): Promise<void> {
	customerImageArgs(config);
	const { image } = config;
	let info = await inspectImage(options.run, image);
	if (!info) {
		const free = await options.freeBytes();
		if (free === null || free < options.limits.minFreeBytes) {
			throw diskFull();
		}
		options.onProgress(`Pulling ${image}`, 0);
		await pullWatched(image, options);
		info = await inspectImage(options.run, image);
	}
	if (!info) {
		throw new AgentError("internal", "The image is missing after its pull");
	}
	const issue = imageInfoIssue(
		info,
		config.dataMountPath,
		options.limits.maxUnpackedBytes
	);
	if (issue) {
		await removeCustomerImage(options.run, image);
		refuse(issue);
	}
	options.onProgress("Image ready", 1);
}

/** Delete one image of a customer. Never fails: a used image just stays. */
export async function removeCustomerImage(
	run: DockerRun,
	image: string
): Promise<void> {
	const result = await run(["image", "rm", image]);
	if (result.code !== 0) {
		log.warn("could not delete an image", { stderr: lastLine(result.stderr) });
	}
}
