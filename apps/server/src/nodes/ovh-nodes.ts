import { OVH_FLAVOR_SPECS } from "@alchemy/shared/ovh";

import { OVH_API_URLS, type OvhConfig } from "../config-ovh";
import {
	isOvhNotFound,
	OvhApi,
	type OvhFlavor,
	type OvhImage,
	type OvhInstance,
	type OvhVolume,
	ovhApiRegion,
} from "./ovh-api";

/**
 * The OVHcloud side of a VM, for Ryu nodes (./ovh-node-provider.ts) and
 * game servers (`PROVISIONER_DRIVER=ovh`): its instance and its block
 * storage volume (the data that outlives an instance). OVH instances carry
 * no labels, so every resource has a fixed name and is found by it (or by
 * an id Alchemy stored): each step is idempotent and a half-done one
 * completes when called again. OVH has no network firewall: the VM filters
 * its own inbound traffic (packages/infra/src/ovh-inbound.ts).
 */

/** Time source of the waits (tests advance it without waiting). */
export interface OvhClock {
	now: () => number;
	/** Resolves after `ms`, or early when `signal` aborts. */
	sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const realClock: OvhClock = {
	now: () => Date.now(),
	sleep: (ms, signal) =>
		new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				signal.removeEventListener("abort", done);
				resolve();
			};
			const timer = setTimeout(done, ms);
			signal.addEventListener("abort", done, { once: true });
		}),
};

/** Block storage type of every volume (`cloud.volume.VolumeTypeEnum`). */
export const OVH_VOLUME_TYPE = "high-speed";
const POLL_MS = 5000;
const INSTANCE_TIMEOUT_MS = 15 * 60_000;
const VOLUME_TIMEOUT_MS = 5 * 60_000;
/** The signal of a call nobody aborts (the node service has no job to cancel). */
const NEVER_ABORTED = new AbortController().signal;

/**
 * OVH cannot hold the VM now: the project quota is full
 * (`quota_exceeded`) or the region has none of its flavors in stock
 * (`capacity_unavailable`). The message carries the words the job error
 * classifier reads ("quota", "unavailable in this location").
 */
export class OvhCapacityError extends Error {
	readonly code: "capacity_unavailable" | "quota_exceeded";

	constructor(code: OvhCapacityError["code"], message: string) {
		super(message);
		this.name = "OvhCapacityError";
		this.code = code;
	}
}

/** The fixed names of a VM's resources. */
export interface OvhVmNames {
	instance: string;
	volume: string;
}

export const ovhVmNames = (base: string): OvhVmNames => ({
	instance: base,
	volume: `${base}-data`,
});

export interface OvhInstanceInput {
	flavorId: string;
	imageId: string;
	name: string;
	region: string;
	/** The first-boot script (packages/infra/src/ovh-node-boot.ts). */
	userData: string;
}

export interface OvhNodesOptions {
	api: OvhApi;
	clock?: OvhClock;
	/** Poll interval of resource states (default 5 s). */
	pollMs?: number;
	/** Instance start and volume state timeouts (defaults 15 and 5 min). */
	timeouts?: { instanceMs?: number; volumeMs?: number };
}

interface WaitCheck<T> {
	done: (value: T) => boolean;
	failed?: (value: T) => string | null;
}

interface WaitOptions {
	clock: OvhClock;
	pollMs: number;
	signal: AbortSignal;
	timeoutMs: number;
}

/**
 * Polls `read` until `done`; a `failed` message ends it early. Throws on
 * abort ("aborted") and timeout ("timed out"), the words the job error
 * classifier reads.
 */
async function waitUntil<T>(
	what: string,
	read: () => Promise<T>,
	check: WaitCheck<T>,
	options: WaitOptions,
	deadline = options.clock.now() + options.timeoutMs
): Promise<T> {
	if (options.signal.aborted) {
		throw new Error(`OVH ${what} was aborted`);
	}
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
	return waitUntil(what, read, check, options, deadline);
}

/** A resource already gone reads as null. */
const gone = (error: unknown): null => {
	if (isOvhNotFound(error)) {
		return null;
	}
	throw error;
};

/** A listed flavor has at least the vCPU and RAM the plan table was built on. */
const meetsSpec = (flavor: OvhFlavor, name: string): boolean => {
	const spec = OVH_FLAVOR_SPECS[name];
	return !spec || (flavor.vcpus >= spec.vcpus && flavor.ram >= spec.ramGb);
};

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

export class OvhNodes {
	readonly api: OvhApi;
	private readonly options: OvhNodesOptions;

	constructor(options: OvhNodesOptions) {
		this.api = options.api;
		this.options = options;
	}

	private wait(kind: "instance" | "volume", signal: AbortSignal): WaitOptions {
		const { timeouts } = this.options;
		return {
			clock: this.options.clock ?? realClock,
			pollMs: this.options.pollMs ?? POLL_MS,
			signal,
			timeoutMs:
				kind === "instance"
					? (timeouts?.instanceMs ?? INSTANCE_TIMEOUT_MS)
					: (timeouts?.volumeMs ?? VOLUME_TIMEOUT_MS),
		};
	}

	/** An instance: by stored id, else by name in the region. */
	async findInstance(
		region: string,
		name: string,
		storedId?: string | null
	): Promise<OvhInstance | null> {
		const stored = storedId
			? await this.api.getInstance(storedId).catch(gone)
			: null;
		if (stored && stored.status !== "DELETED") {
			return stored;
		}
		const listed = await this.api.listInstances(region);
		return (
			listed.find(
				(instance) => instance.name === name && instance.status !== "DELETED"
			) ?? null
		);
	}

	/** A volume: by stored id, else by name in the region. */
	async findVolume(
		region: string,
		name: string,
		storedId?: string | null
	): Promise<OvhVolume | null> {
		const stored = storedId
			? await this.api.getVolume(storedId).catch(gone)
			: null;
		if (stored && stored.status !== "deleted") {
			return stored;
		}
		const listed = await this.api.listVolumes(region);
		return (
			listed.find(
				(volume) => volume.name === name && volume.status !== "deleted"
			) ?? null
		);
	}

	/**
	 * The first of `names` that is in stock in the region (a Linux flavor
	 * with at least its catalog vCPU and RAM); `fallback` when it is not
	 * the first.
	 */
	async pickFlavor(
		region: string,
		names: readonly string[]
	): Promise<{ fallback: boolean; flavor: OvhFlavor }> {
		const flavors = await this.api.listFlavors(region);
		for (const [index, name] of names.entries()) {
			const flavor = flavors.find(
				(candidate) =>
					candidate.name === name &&
					candidate.osType === "linux" &&
					candidate.available &&
					meetsSpec(candidate, name)
			);
			if (flavor) {
				return { fallback: index > 0, flavor };
			}
		}
		throw new OvhCapacityError(
			"capacity_unavailable",
			`OVH flavors ${names.join(" and ")} are unavailable in this location (${region})`
		);
	}

	/** The active image of that name in the region. */
	async findImage(region: string, name: string): Promise<OvhImage> {
		const image = (await this.api.listImages(region)).find(
			(candidate) => candidate.name === name && candidate.status === "active"
		);
		if (!image) {
			throw new Error(`OVH image "${name}" is unavailable in ${region}`);
		}
		return image;
	}

	/** Refuses a create the project quota of the region cannot hold. */
	async assertQuota(
		region: string,
		needs: {
			cores: number;
			instances: number;
			volumeGb: number;
			volumes: number;
		}
	): Promise<void> {
		const quota = (await this.api.listQuotas()).find(
			(entry) => entry.region === ovhApiRegion(region)
		);
		const over: string[] = [];
		const instance = quota?.instance;
		const volume = quota?.volume;
		if (
			instance &&
			instance.usedInstances + needs.instances > instance.maxInstances
		) {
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
			throw new OvhCapacityError(
				"quota_exceeded",
				`OVH project quota reached in ${region}: ${over.join(", ")}`
			);
		}
	}

	/** A new blank volume (quota checked), available when this returns. */
	async createVolume(
		input: {
			description: string;
			name: string;
			region: string;
			sizeGb: number;
		},
		signal: AbortSignal = NEVER_ABORTED
	): Promise<OvhVolume> {
		await this.assertQuota(input.region, {
			cores: 0,
			instances: 0,
			volumeGb: input.sizeGb,
			volumes: 1,
		});
		const created = await this.api.createVolume({
			description: input.description,
			name: input.name,
			region: input.region,
			size: input.sizeGb,
			type: OVH_VOLUME_TYPE,
		});
		return this.waitForVolume(
			created.id,
			(volume) => volume.status === "available",
			signal
		);
	}

	/**
	 * Grows a detached volume to `floorGb` (never shrinks). An attached
	 * volume is left as it is: it grows at its next detach.
	 */
	async growDetached(
		volume: OvhVolume,
		floorGb: number,
		signal: AbortSignal = NEVER_ABORTED
	): Promise<OvhVolume> {
		if (volume.size >= floorGb || volume.attachedTo.length > 0) {
			return volume;
		}
		await this.api.upsizeVolume(volume.id, floorGb);
		return this.waitForVolume(
			volume.id,
			(current) => current.status === "available" && current.size >= floorGb,
			signal
		);
	}

	/**
	 * A new instance with the volume attached, active when this returns.
	 * `created` runs once OVH has the instance (callers store its id, so a
	 * failed job finds and replaces it).
	 */
	async createInstance(
		input: OvhInstanceInput,
		volumeId: string,
		options: {
			created?: (instance: OvhInstance) => Promise<void>;
			signal?: AbortSignal;
		} = {}
	): Promise<OvhInstance> {
		const signal = options.signal ?? NEVER_ABORTED;
		const created = await this.api.createInstance(input);
		await options.created?.(created);
		const active = await waitUntil(
			"VM start",
			() => this.api.getInstance(created.id),
			{
				done: (instance) => instance.status === "ACTIVE",
				failed: (instance) =>
					instance.status === "ERROR"
						? `OVH VM ${created.id} went into ERROR while starting`
						: null,
			},
			this.wait("instance", signal)
		);
		await this.api.attachVolume(volumeId, created.id);
		await this.waitForVolume(
			volumeId,
			(volume) => volume.attachedTo.includes(created.id),
			signal
		);
		return active;
	}

	/** Detaches the volume (when attached to it) and deletes the instance. */
	async removeInstance(
		instance: OvhInstance,
		volumeId: string | null,
		signal: AbortSignal = NEVER_ABORTED
	): Promise<void> {
		const volume = volumeId
			? await this.api.getVolume(volumeId).catch(gone)
			: null;
		if (volume?.attachedTo.includes(instance.id)) {
			await this.api.detachVolume(volume.id, instance.id);
			await this.waitForVolume(
				volume.id,
				(current) => !current.attachedTo.includes(instance.id),
				signal
			);
		}
		await this.api.deleteInstance(instance.id).catch(gone);
		await waitUntil(
			"VM deletion",
			() => this.api.getInstance(instance.id).catch(gone),
			{ done: (current) => current === null || current.status === "DELETED" },
			this.wait("instance", signal)
		);
	}

	/** Deletes a volume (its instance is gone) and waits until OVH has. */
	async deleteVolume(
		volumeId: string,
		signal: AbortSignal = NEVER_ABORTED
	): Promise<void> {
		await this.api.deleteVolume(volumeId).catch(gone);
		await waitUntil(
			"volume deletion",
			() => this.api.getVolume(volumeId).catch(gone),
			{ done: (current) => current === null || current.status === "deleted" },
			this.wait("volume", signal)
		);
	}

	private waitForVolume(
		volumeId: string,
		done: (volume: OvhVolume) => boolean,
		signal: AbortSignal
	): Promise<OvhVolume> {
		return waitUntil(
			"volume",
			() => this.api.getVolume(volumeId),
			{
				done,
				failed: (volume) =>
					volume.status.startsWith("error")
						? `OVH volume ${volumeId} is in state ${volume.status}`
						: null,
			},
			this.wait("volume", signal)
		);
	}
}

/** The OVH client of the configured project (`OVH_*`). */
export const ovhNodesFor = (ovh: OvhConfig): OvhNodes =>
	new OvhNodes({
		api: new OvhApi({
			applicationKey: ovh.applicationKey,
			applicationSecret: ovh.applicationSecret,
			baseUrl: OVH_API_URLS[ovh.endpoint],
			consumerKey: ovh.consumerKey,
			projectId: ovh.projectId,
		}),
	});
