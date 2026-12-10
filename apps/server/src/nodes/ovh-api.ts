import { createHash } from "node:crypto";

/**
 * The OVHcloud Public Cloud API as Alchemy uses it: one method per call,
 * bound to one project (`/cloud/project/{serviceName}`) and one API
 * endpoint (`OVH_ENDPOINT`). Every request is signed with the application
 * secret and the consumer key; the signature uses OVH's clock, so the
 * offset to it is read once from `GET /auth/time` (an offset of more than
 * five minutes is refused, not used). The types carry the
 * fields Alchemy reads (models of `https://eu.api.ovh.com/1.0/cloud.json`).
 * Used by ./ovh-nodes.ts (node provider and `PROVISIONER_DRIVER=ovh`).
 */

/** `cloud.instance.Instance` (`status`: ACTIVE, BUILD, ERROR, DELETED, ...). */
export interface OvhInstance {
	id: string;
	ipAddresses: {
		ip: string;
		/** `public` or `private`. */
		type: string;
		version: number;
	}[];
	name: string;
	region: string;
	status: string;
}

/** `cloud.volume.Volume` (`status`: creating, available, in-use, error, ...). */
export interface OvhVolume {
	/** Instance ids the volume is attached to. */
	attachedTo: string[];
	id: string;
	name: string;
	region: string;
	/** GB. */
	size: number;
	status: string;
}

/** `cloud.flavor.Flavor`. */
export interface OvhFlavor {
	/** In stock in the region now. */
	available: boolean;
	id: string;
	name: string;
	osType: string;
	/** GiB. */
	ram: number;
	vcpus: number;
}

/** `cloud.image.Image`. */
export interface OvhImage {
	id: string;
	name: string;
	status: string;
}

/** `cloud.quota.Quotas`: instance and volume usage of one region. */
export interface OvhQuota {
	instance: {
		maxCores: number;
		maxInstances: number;
		usedCores: number;
		usedInstances: number;
	} | null;
	/** Uppercase (`GRA11`). */
	region: string;
	volume: {
		maxGigabytes: number;
		maxVolumeCount: number;
		usedGigabytes: number;
		volumeCount: number;
	} | null;
}

/**
 * A region as the OVH API names it. Alchemy's config and node requests
 * use lowercase names (`gra11`, as the node API's region pattern wants);
 * the API lists and expects uppercase ones (`GRA11`).
 */
export const ovhApiRegion = (region: string): string => region.toUpperCase();

/** `fetch` as the client calls it (tests pass a fake OVH). */
export type OvhFetch = (
	input: string,
	init: {
		body?: string;
		headers: Record<string, string>;
		method: string;
		signal?: AbortSignal;
	}
) => Promise<Response>;

export interface OvhApiOptions {
	applicationKey: string;
	applicationSecret: string;
	/** The API root, e.g. `https://eu.api.ovh.com/1.0`. */
	baseUrl: string;
	consumerKey: string;
	fetch?: OvhFetch;
	/** The local clock in ms (tests). */
	now?: () => number;
	/** The Public Cloud project id. */
	projectId: string;
	/** Waits between the tries of a read (tests answer at once). */
	sleep?: (ms: number) => Promise<void>;
	/** Per request; default 30 s. */
	timeoutMs?: number;
}

/**
 * A non-2xx answer of the OVH API. The message names the operation and
 * OVH's text, never a credential, a signature or a request body.
 */
export class OvhApiError extends Error {
	/** OVH's own text of the failure, without the operation. */
	readonly detail: string;
	/** OVH's error class (`Client::NotFound`), when the body has one. */
	readonly errorClass: string | null;
	/** `<METHOD> <path>` below the project, e.g. `POST /instance`. */
	readonly operation: string;
	readonly status: number;

	constructor(input: {
		errorClass: string | null;
		message: string;
		operation: string;
		status: number;
	}) {
		super(`OVH ${input.operation} failed: ${input.status} ${input.message}`);
		this.name = "OvhApiError";
		this.detail = input.message;
		this.errorClass = input.errorClass;
		this.operation = input.operation;
		this.status = input.status;
	}
}

/** Whether an error is an OVH 404 (the resource is gone). */
export const isOvhNotFound = (error: unknown): boolean =>
	error instanceof OvhApiError && error.status === 404;

const DEFAULT_TIMEOUT_MS = 30_000;
/** Tries of a read that met a 429, a 5xx or a network error. */
const READ_TRIES = 3;
const READ_RETRY_MS = 2000;
const ERROR_TEXT_LIMIT = 300;
/**
 * The furthest OVH's clock may be from ours, in seconds. An NTP-synced
 * host is within a second or two of OVH; five minutes is the clock skew
 * other signed APIs allow (AWS SigV4, Kerberos), so a larger offset is a
 * broken host clock or a broken or hostile `/auth/time`, and no request is
 * signed with it.
 */
const MAX_CLOCK_OFFSET_SECONDS = 300;

type Method = "DELETE" | "GET" | "POST";

const retryable = (error: unknown): boolean =>
	!(error instanceof OvhApiError) ||
	error.status === 429 ||
	error.status >= 500;

/** The `X-Ovh-Signature` of one request. */
export function ovhSignature(input: {
	applicationSecret: string;
	body: string;
	consumerKey: string;
	method: string;
	timestamp: number;
	url: string;
}): string {
	const payload = [
		input.applicationSecret,
		input.consumerKey,
		input.method,
		input.url,
		input.body,
		String(input.timestamp),
	].join("+");
	return `$1$${createHash("sha1").update(payload).digest("hex")}`;
}

export class OvhApi {
	private readonly options: OvhApiOptions;
	/** OVH's clock minus ours, in seconds; null until read. */
	private offsetSeconds: number | null = null;

	constructor(options: OvhApiOptions) {
		this.options = options;
	}

	private get doFetch(): OvhFetch {
		return this.options.fetch ?? (fetch as unknown as OvhFetch);
	}

	private nowSeconds(): number {
		return Math.floor((this.options.now ?? Date.now)() / 1000);
	}

	private signal(): AbortSignal {
		return AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	}

	private async timestamp(): Promise<number> {
		if (this.offsetSeconds === null) {
			const response = await this.doFetch(`${this.options.baseUrl}/auth/time`, {
				headers: { Accept: "application/json" },
				method: "GET",
				signal: this.signal(),
			});
			if (!response.ok) {
				throw new OvhApiError({
					errorClass: null,
					message: "could not read OVH's time",
					operation: "GET /auth/time",
					status: response.status,
				});
			}
			const offset = Number(await response.json()) - this.nowSeconds();
			// Not kept: the next request reads OVH's time again.
			if (
				!Number.isSafeInteger(offset) ||
				Math.abs(offset) > MAX_CLOCK_OFFSET_SECONDS
			) {
				throw new Error(
					`OVH GET /auth/time is not within ${MAX_CLOCK_OFFSET_SECONDS} s of this host's clock: check the host's time (NTP) and OVH_ENDPOINT`
				);
			}
			this.offsetSeconds = offset;
		}
		return this.nowSeconds() + this.offsetSeconds;
	}

	private async send(
		method: Method,
		path: string,
		body: unknown,
		query: Record<string, string>
	): Promise<unknown> {
		const { options } = this;
		const operation = `${method} ${path}`;
		const url = new URL(
			`${options.baseUrl}/cloud/project/${encodeURIComponent(options.projectId)}${path}`
		);
		for (const [key, value] of Object.entries(query)) {
			url.searchParams.set(key, value);
		}
		const text = body === undefined ? "" : JSON.stringify(body);
		const timestamp = await this.timestamp();
		const headers: Record<string, string> = {
			Accept: "application/json",
			"X-Ovh-Application": options.applicationKey,
			"X-Ovh-Consumer": options.consumerKey,
			"X-Ovh-Signature": ovhSignature({
				applicationSecret: options.applicationSecret,
				body: text,
				consumerKey: options.consumerKey,
				method,
				timestamp,
				url: url.toString(),
			}),
			"X-Ovh-Timestamp": String(timestamp),
		};
		if (body !== undefined) {
			headers["Content-Type"] = "application/json";
		}
		const response = await this.doFetch(url.toString(), {
			...(body === undefined ? {} : { body: text }),
			headers,
			method,
			signal: this.signal(),
		});
		const raw = await response.text();
		if (!response.ok) {
			let parsed: { class?: unknown; message?: unknown } = {};
			try {
				parsed = JSON.parse(raw) as typeof parsed;
			} catch {
				parsed = { message: raw };
			}
			throw new OvhApiError({
				errorClass: typeof parsed.class === "string" ? parsed.class : null,
				message: String(parsed.message ?? "").slice(0, ERROR_TEXT_LIMIT),
				operation,
				status: response.status,
			});
		}
		return raw === "" ? null : JSON.parse(raw);
	}

	/** A request; reads are tried again on 429, 5xx and network errors. */
	private async request<T>(
		method: Method,
		path: string,
		input: { body?: unknown; query?: Record<string, string> } = {},
		attempt = 1
	): Promise<T> {
		try {
			return (await this.send(
				method,
				path,
				input.body,
				input.query ?? {}
			)) as T;
		} catch (error) {
			const tries = method === "GET" ? READ_TRIES : 1;
			if (attempt >= tries || !retryable(error)) {
				throw error;
			}
			const sleep =
				this.options.sleep ??
				((ms: number) =>
					new Promise<void>((resolve) => setTimeout(resolve, ms)));
			await sleep(READ_RETRY_MS * attempt);
			return this.request(method, path, input, attempt + 1);
		}
	}

	listInstances(region: string): Promise<OvhInstance[]> {
		return this.request("GET", "/instance", {
			query: { region: ovhApiRegion(region) },
		});
	}

	getInstance(id: string): Promise<OvhInstance> {
		return this.request("GET", `/instance/${encodeURIComponent(id)}`);
	}

	/** Hourly billing; `userData` is the first-boot script as plain text. */
	createInstance(body: {
		flavorId: string;
		imageId: string;
		name: string;
		region: string;
		userData: string;
	}): Promise<OvhInstance> {
		return this.request("POST", "/instance", {
			body: {
				...body,
				monthlyBilling: false,
				region: ovhApiRegion(body.region),
			},
		});
	}

	async deleteInstance(id: string): Promise<void> {
		await this.request("DELETE", `/instance/${encodeURIComponent(id)}`);
	}

	listVolumes(region: string): Promise<OvhVolume[]> {
		return this.request("GET", "/volume", {
			query: { region: ovhApiRegion(region) },
		});
	}

	getVolume(id: string): Promise<OvhVolume> {
		return this.request("GET", `/volume/${encodeURIComponent(id)}`);
	}

	createVolume(body: {
		description: string;
		name: string;
		region: string;
		size: number;
		type: string;
	}): Promise<OvhVolume> {
		return this.request("POST", "/volume", {
			body: { ...body, region: ovhApiRegion(body.region) },
		});
	}

	async deleteVolume(id: string): Promise<void> {
		await this.request("DELETE", `/volume/${encodeURIComponent(id)}`);
	}

	async attachVolume(id: string, instanceId: string): Promise<void> {
		await this.request("POST", `/volume/${encodeURIComponent(id)}/attach`, {
			body: { instanceId },
		});
	}

	async detachVolume(id: string, instanceId: string): Promise<void> {
		await this.request("POST", `/volume/${encodeURIComponent(id)}/detach`, {
			body: { instanceId },
		});
	}

	async upsizeVolume(id: string, size: number): Promise<void> {
		await this.request("POST", `/volume/${encodeURIComponent(id)}/upsize`, {
			body: { size },
		});
	}

	listFlavors(region: string): Promise<OvhFlavor[]> {
		return this.request("GET", "/flavor", {
			query: { region: ovhApiRegion(region) },
		});
	}

	listImages(region: string): Promise<OvhImage[]> {
		return this.request("GET", "/image", {
			query: { osType: "linux", region: ovhApiRegion(region) },
		});
	}

	/** Usage and limits of every region of the project. */
	listQuotas(): Promise<OvhQuota[]> {
		return this.request("GET", "/quota");
	}
}
