import type { PlanId } from "@alchemy/shared/plans";
import { OVH_FLAVOR_SPECS, ovhFlavorsFor } from "@alchemy/shared/ovh";

import {
	isOvhNotFound,
	type OvhCloudApi,
	type OvhFlavor,
	type OvhImage,
	type OvhInstance,
	type OvhVolume,
} from "./api";

/** Time source of the OVH driver (tests advance it without waiting). */
export interface OvhClock {
	now: () => number;
	/** Resolves after `ms`, or early when `signal` aborts. */
	sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const realClock: OvhClock = {
	now: () => Date.now(),
	sleep: (ms, signal) =>
		new Promise((resolve) => {
			const timer = setTimeout(done, ms);
			function done() {
				clearTimeout(timer);
				signal.removeEventListener("abort", done);
				resolve();
			}
			signal.addEventListener("abort", done, { once: true });
		}),
};

/**
 * The OVH image every game VM boots, the counterpart of `ubuntu-24.04` on
 * Hetzner (`GAME_SERVER_IMAGE`). Matched by name in the region's image list.
 */
export const OVH_IMAGE_NAME = "Ubuntu 24.04";
/** Block storage type of the data volume (`cloud.volume.VolumeTypeEnum`). */
export const OVH_VOLUME_TYPE = "high-speed";

export interface WaitOptions {
	clock: OvhClock;
	pollMs: number;
	signal: AbortSignal;
	timeoutMs: number;
}

/**
 * Poll `read` until `done`; a `failed` message ends it early. Throws on
 * abort ("aborted") and timeout ("timed out"), the words the job error
 * classifier reads.
 */
export async function waitUntil<T>(
	what: string,
	read: () => Promise<T>,
	check: { done: (value: T) => boolean; failed?: (value: T) => string | null },
	options: WaitOptions
): Promise<T> {
	const deadline = options.clock.now() + options.timeoutMs;
	for (;;) {
		if (options.signal.aborted) {
			throw new Error(`OVH ${what} was aborted`);
		}
		// biome-ignore lint/performance/noAwaitInLoops: polling one resource
		const value = await read();
		const failure = check.failed?.(value) ?? null;
		if (failure) {
			throw new Error(failure);
		}
		if (check.done(value)) {
			return value;
		}
		if (options.clock.now() >= deadline) {
			throw new Error(
				`OVH ${what} timed out after ${Math.round(options.timeoutMs / 1000)}s`
			);
		}
		await options.clock.sleep(options.pollMs, options.signal);
	}
}

/** Deterministic names, so a crashed job finds what it created. */
export function ovhResourceNames(stage: string): {
	instance: string;
	volume: string;
} {
	return { instance: stage, volume: `${stage}-data` };
}

/** The instance of a server: by stored id, else by name in the region. */
export async function findInstance(
	api: OvhCloudApi,
	region: string,
	storedId: string | null | undefined,
	name: string
): Promise<OvhInstance | null> {
	if (storedId) {
		try {
			const instance = await api.getInstance(storedId);
			if (instance.status !== "DELETED") {
				return instance;
			}
		} catch (error) {
			if (!isOvhNotFound(error)) {
				throw error;
			}
		}
	}
	const listed = await api.listInstances(region);
	return (
		listed.find(
			(instance) => instance.name === name && instance.status !== "DELETED"
		) ?? null
	);
}

/** The data volume of a server: by stored id, else by name in the region. */
export async function findVolume(
	api: OvhCloudApi,
	region: string,
	storedId: string | null | undefined,
	name: string
): Promise<OvhVolume | null> {
	if (storedId) {
		try {
			const volume = await api.getVolume(storedId);
			if (volume.status !== "deleted") {
				return volume;
			}
		} catch (error) {
			if (!isOvhNotFound(error)) {
				throw error;
			}
		}
	}
	const listed = await api.listVolumes(region);
	return (
		listed.find(
			(volume) => volume.name === name && volume.status !== "deleted"
		) ?? null
	);
}

export interface FlavorChoice {
	flavor: OvhFlavor;
	/** True when the plan's primary flavor was out of stock. */
	fallback: boolean;
}

/**
 * The plan's flavor in the region: the primary one when in stock, else
 * the fallback. Throws an "unavailable in this location" error (the
 * classifier's no-stock wording) when neither can be created.
 */
export async function pickFlavor(
	api: OvhCloudApi,
	region: string,
	planId: PlanId
): Promise<FlavorChoice> {
	const flavors = await api.listFlavors(region);
	const names = ovhFlavorsFor(planId);
	for (const [index, name] of names.entries()) {
		const flavor = flavors.find(
			(candidate) =>
				candidate.name === name &&
				candidate.osType === "linux" &&
				candidate.available
		);
		if (flavor && meetsSpec(flavor, name)) {
			return { fallback: index > 0, flavor };
		}
	}
	throw new Error(
		`OVH flavors ${names.join(" and ")} are unavailable in this location (${region})`
	);
}

/** A listed flavor still has the vCPU and RAM the plan table was built on. */
function meetsSpec(flavor: OvhFlavor, name: string): boolean {
	const spec = OVH_FLAVOR_SPECS[name];
	return Boolean(spec && flavor.vcpus >= spec.vcpus && flavor.ram >= spec.ramGb);
}

/** The {@link OVH_IMAGE_NAME} image of the region. */
export async function findImage(
	api: OvhCloudApi,
	region: string
): Promise<OvhImage> {
	const image = (await api.listImages(region)).find(
		(candidate) =>
			candidate.name === OVH_IMAGE_NAME && candidate.status === "active"
	);
	if (!image) {
		throw new Error(`OVH image "${OVH_IMAGE_NAME}" is unavailable in ${region}`);
	}
	return image;
}

/**
 * Refuse a create the project quota cannot hold (the OVH counterpart of
 * the Hetzner account limits): the message says "quota", so the job fails
 * without a retry and is classified as a capacity problem.
 */
export async function assertQuota(
	api: OvhCloudApi,
	region: string,
	needs: { cores: number; instances: number; volumeGb: number; volumes: number }
): Promise<void> {
	const quota = (await api.listQuotas()).find((entry) => entry.region === region);
	if (!quota) {
		return;
	}
	const over: string[] = [];
	const { instance, volume } = quota;
	if (instance && instance.usedInstances + needs.instances > instance.maxInstances) {
		over.push(`instances ${instance.usedInstances}/${instance.maxInstances}`);
	}
	if (instance && instance.usedCores + needs.cores > instance.maxCores) {
		over.push(`vCPUs ${instance.usedCores}/${instance.maxCores}`);
	}
	if (volume && volume.volumeCount + needs.volumes > volume.maxVolumeCount) {
		over.push(`volumes ${volume.volumeCount}/${volume.maxVolumeCount}`);
	}
	if (volume && volume.usedGigabytes + needs.volumeGb > volume.maxGigabytes) {
		over.push(`volume GB ${volume.usedGigabytes}/${volume.maxGigabytes}`);
	}
	if (over.length > 0) {
		throw new Error(`OVH project quota reached in ${region}: ${over.join(", ")}`);
	}
}

/** Public IPv4 and IPv6 of an instance (`ipAddresses[].type` "public"). */
export function publicAddresses(instance: OvhInstance): {
	ipv4: string | null;
	ipv6: string | null;
} {
	const pick = (version: number) =>
		instance.ipAddresses.find(
			(address) => address.type === "public" && address.version === version
		)?.ip ?? null;
	return { ipv4: pick(4), ipv6: pick(6) };
}
