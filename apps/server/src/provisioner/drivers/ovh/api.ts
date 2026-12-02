/**
 * The OVHcloud Public Cloud API as the OVH driver uses it: one method per
 * call, every request and response type taken from the official schema
 * (`https://eu.api.ovh.com/1.0/cloud.json`, read 30 Nov 2026; model names
 * in the comments). Paths are relative to
 * `/cloud/project/{serviceName}`; the implementation is bound to one
 * project and one API endpoint, signs every request and handles the
 * server time offset and retries. The driver never sees a credential.
 *
 * Implementations throw {@link OvhApiError} for every non-2xx answer and
 * {@link OvhTimeoutError} when a request does not answer in time.
 */

/** `cloud.instance.InstanceStatusEnum`. */
export type OvhInstanceStatus =
	| "ACTIVE"
	| "BUILD"
	| "BUILDING"
	| "DELETED"
	| "DELETING"
	| "ERROR"
	| "HARD_REBOOT"
	| "MIGRATING"
	| "PASSWORD"
	| "PAUSED"
	| "REBOOT"
	| "REBUILD"
	| "RESCUE"
	| "RESCUED"
	| "RESCUING"
	| "RESIZE"
	| "RESIZED"
	| "RESUMING"
	| "REVERT_RESIZE"
	| "SHELVED"
	| "SHELVED_OFFLOADED"
	| "SHELVING"
	| "SHUTOFF"
	| "SNAPSHOTTING"
	| "SOFT_DELETED"
	| "STOPPED"
	| "SUSPENDED"
	| "UNKNOWN"
	| "UNRESCUING"
	| "UNSHELVING"
	| "VERIFY_RESIZE";

/** `cloud.instance.IpAddress`. */
export interface OvhIpAddress {
	gatewayIp: string | null;
	ip: string;
	networkId: string;
	/** Address type (the schema types it as a plain string). */
	type: string;
	version: number;
}

/** `cloud.instance.Instance` (the fields the driver reads). */
export interface OvhInstance {
	created: string;
	flavorId: string;
	id: string;
	imageId: string;
	ipAddresses: OvhIpAddress[];
	name: string;
	region: string;
	status: OvhInstanceStatus;
}

/** `cloud.ProjectInstanceCreation` (hourly billing: `monthlyBilling` unset). */
export interface OvhInstanceCreation {
	flavorId: string;
	imageId: string;
	name: string;
	region: string;
	userData: string;
}

/** `cloud.flavor.Flavor` (the fields the driver reads). */
export interface OvhFlavor {
	/** In stock in the region. */
	available: boolean;
	id: string;
	name: string;
	osType: string;
	/** GiB. */
	ram: number;
	region: string;
	vcpus: number;
}

/** `cloud.image.Image` (the fields the driver reads). */
export interface OvhImage {
	id: string;
	name: string;
	region: string;
	status: string;
}

/** `cloud.volume.VolumeStatusEnum`. */
export type OvhVolumeStatus =
	| "attaching"
	| "available"
	| "awaiting-transfer"
	| "backing-up"
	| "creating"
	| "deleted"
	| "deleting"
	| "detaching"
	| "downloading"
	| "error"
	| "error_backing-up"
	| "error_deleting"
	| "error_extending"
	| "error_restoring"
	| "extending"
	| "in-use"
	| "maintenance"
	| "reserved"
	| "restoring-backup"
	| "retyping"
	| "snapshotting"
	| "uploading";

/** `cloud.volume.VolumeTypeEnum`. */
export type OvhVolumeType =
	| "classic"
	| "classic-luks"
	| "classic-multiattach"
	| "high-speed"
	| "high-speed-gen2"
	| "high-speed-gen2-luks"
	| "high-speed-luks";

/** `cloud.volume.Volume` (the fields the driver reads). */
export interface OvhVolume {
	/** Instance ids the volume is attached to. */
	attachedTo: string[];
	id: string;
	name: string;
	region: string;
	/** GB. */
	size: number;
	status: OvhVolumeStatus;
	type: OvhVolumeType;
}

/** `cloud.ProjectVolumeCreation`. */
export interface OvhVolumeCreation {
	description: string;
	name: string;
	region: string;
	/** GiB. */
	size: number;
	type: OvhVolumeType;
}

/** `cloud.quota.Quotas` (instance and volume usage of one region). */
export interface OvhRegionQuota {
	instance: {
		maxCores: number;
		maxInstances: number;
		maxRam: number;
		usedCores: number;
		usedInstances: number;
		usedRAM: number;
	} | null;
	region: string;
	volume: {
		maxGigabytes: number;
		maxVolumeCount: number;
		usedGigabytes: number;
		volumeCount: number;
	} | null;
}

export interface OvhCloudApi {
	/** POST /volume/{volumeId}/attach (`cloud.ProjectVolumeAttachCreation`). */
	attachVolume(volumeId: string, instanceId: string): Promise<OvhVolume>;
	/** POST /instance. */
	createInstance(body: OvhInstanceCreation): Promise<OvhInstance>;
	/** POST /volume. */
	createVolume(body: OvhVolumeCreation): Promise<OvhVolume>;
	/** DELETE /instance/{instanceId}. */
	deleteInstance(instanceId: string): Promise<void>;
	/** DELETE /volume/{volumeId}. */
	deleteVolume(volumeId: string): Promise<void>;
	/** POST /volume/{volumeId}/detach (`cloud.ProjectVolumeDetachCreation`). */
	detachVolume(volumeId: string, instanceId: string): Promise<OvhVolume>;
	/** GET /instance/{instanceId}. */
	getInstance(instanceId: string): Promise<OvhInstance>;
	/** GET /volume/{volumeId}. */
	getVolume(volumeId: string): Promise<OvhVolume>;
	/** GET /flavor?region= */
	listFlavors(region: string): Promise<OvhFlavor[]>;
	/** GET /image?region=&osType=linux */
	listImages(region: string): Promise<OvhImage[]>;
	/** GET /instance?region= */
	listInstances(region: string): Promise<OvhInstance[]>;
	/** GET /quota */
	listQuotas(): Promise<OvhRegionQuota[]>;
	/** GET /volume?region= */
	listVolumes(region: string): Promise<OvhVolume[]>;
	/** POST /instance/{instanceId}/resize (`cloud.ProjectInstanceResizeCreation`). */
	resizeInstance(instanceId: string, flavorId: string): Promise<OvhInstance>;
	/** POST /volume/{volumeId}/upsize (`cloud.ProjectVolumeUpsizeCreation`). */
	upsizeVolume(volumeId: string, size: number): Promise<OvhVolume>;
}

/**
 * A non-2xx answer of the OVH API. The message names the operation and
 * status (never a credential, a signature or the project id), so job logs
 * and `classifyJobError` can read it: "429" and "5xx" map to rate limited
 * and provider errors.
 */
export class OvhApiError extends Error {
	/** OVH's error `class` (e.g. `Client::Forbidden`), when the body has one. */
	readonly errorClass: string | null;
	/** `<METHOD> <path template>`, e.g. `POST /instance`. */
	readonly operation: string;
	readonly status: number;

	constructor(input: {
		errorClass: string | null;
		message: string;
		operation: string;
		status: number;
	}) {
		super(
			`OVH API error ${input.status} on ${input.operation}: ${input.message}`
		);
		this.name = "OvhApiError";
		this.errorClass = input.errorClass;
		this.operation = input.operation;
		this.status = input.status;
	}
}

/** A request that did not answer within the client's timeout. */
export class OvhTimeoutError extends Error {
	readonly operation: string;

	constructor(operation: string, timeoutMs: number) {
		super(
			`OVH API request ${operation} timed out after ${Math.round(timeoutMs / 1000)}s`
		);
		this.name = "OvhTimeoutError";
		this.operation = operation;
	}
}

/** Whether an error is an OVH 404 (the resource is gone). */
export function isOvhNotFound(error: unknown): boolean {
	return error instanceof OvhApiError && error.status === 404;
}
