import { createLogger } from "../lib/logger";
import type { NodeDns } from "./node-https";

const log = createLogger("nodes.dns");

export const CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4";
/** TTL of a DNS-only record in seconds (Cloudflare's minimum outside Enterprise). */
const DNS_ONLY_TTL = 60;
/** TTL value Cloudflare requires on a proxied record ("automatic"). */
const PROXIED_TTL = 1;
const REQUEST_TIMEOUT_MS = 20_000;
const ERROR_BODY_LIMIT = 300;

type FetchLike = (
	input: string,
	init?: {
		body?: string;
		headers?: Record<string, string>;
		method?: string;
		signal?: AbortSignal;
	}
) => Promise<Response>;

export interface CloudflareDnsOptions {
	/** Base URL (tests); default {@link CLOUDFLARE_API_URL}. */
	baseUrl?: string;
	fetch?: FetchLike;
	/** Whether the records go through Cloudflare's proxy (`NODE_HTTPS_CLOUDFLARE_PROXIED`). */
	proxied: boolean;
	/** API token with DNS edit on the zone, and nothing else. */
	token: string;
	zoneId: string;
}

/** A failed Cloudflare API call; the message never holds the token. */
export class CloudflareDnsError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "CloudflareDnsError";
		this.status = status;
	}
}

interface DnsRecord {
	content: string;
	id: string;
	proxied?: boolean;
	ttl?: number;
}

interface Envelope<T> {
	errors?: { code?: number; message?: string }[];
	result?: T;
	success?: boolean;
}

/** Marks the records Alchemy made: an A record without it is not ours to touch. */
export const NODE_RECORD_COMMENT = "alchemy node (managed, do not edit)";

/**
 * A node's A record in a Cloudflare zone (`NODE_HTTPS_CLOUDFLARE_*`): one
 * record per node name, found by its exact name, created, corrected or
 * deleted. Every call is idempotent. A record of that name that Alchemy
 * did not make (no {@link NODE_RECORD_COMMENT}) is left alone and fails the
 * call, so a typo in the domain cannot overwrite somebody's record.
 */
export class CloudflareDns implements NodeDns {
	private readonly options: CloudflareDnsOptions;

	constructor(options: CloudflareDnsOptions) {
		this.options = options;
	}

	private async call<T>(
		method: "DELETE" | "GET" | "POST" | "PUT",
		path: string,
		body?: unknown
	): Promise<T> {
		const { baseUrl, fetch: fetchLike, token, zoneId } = this.options;
		const send = fetchLike ?? (fetch as FetchLike);
		const response = await send(
			`${baseUrl ?? CLOUDFLARE_API_URL}/zones/${zoneId}/dns_records${path}`,
			{
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					authorization: `Bearer ${token}`,
					"content-type": "application/json",
				},
				method,
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			}
		);
		const raw = await response.text();
		let parsed: Envelope<T> | null = null;
		try {
			parsed = JSON.parse(raw) as Envelope<T>;
		} catch {
			// Not JSON: reported below with the status.
		}
		if (!(response.ok && parsed?.success)) {
			const detail =
				parsed?.errors
					?.map((error) => `${error.code ?? ""} ${error.message ?? ""}`.trim())
					.join("; ") || raw.slice(0, ERROR_BODY_LIMIT);
			throw new CloudflareDnsError(
				`Cloudflare DNS ${method} failed (${response.status}): ${detail}`
					.split(token)
					.join("[redacted]"),
				response.status
			);
		}
		return parsed.result as T;
	}

	/** The A records of exactly this name that Alchemy made; throws on a foreign one. */
	private async records(hostname: string): Promise<DnsRecord[]> {
		const found = await this.call<(DnsRecord & { comment?: string | null })[]>(
			"GET",
			`?type=A&name.exact=${encodeURIComponent(hostname)}&per_page=100`
		);
		const foreign = found.find(
			(record) => record.comment !== NODE_RECORD_COMMENT
		);
		if (foreign) {
			throw new CloudflareDnsError(
				`${hostname} already has an A record that Alchemy did not create; it is left alone`,
				409
			);
		}
		return found;
	}

	/** Point `hostname` at `ipv4` (one record; extra ones of the name are removed). */
	async upsert(hostname: string, ipv4: string): Promise<void> {
		const { proxied } = this.options;
		const wanted = {
			comment: NODE_RECORD_COMMENT,
			content: ipv4,
			name: hostname,
			proxied,
			ttl: proxied ? PROXIED_TTL : DNS_ONLY_TTL,
			type: "A",
		};
		const [first, ...extra] = await this.records(hostname);
		for (const record of extra) {
			await this.call("DELETE", `/${record.id}`);
		}
		if (!first) {
			await this.call("POST", "", wanted);
			log.info("node DNS record created", { hostname, ipv4, proxied });
			return;
		}
		if (
			first.content !== ipv4 ||
			(first.proxied ?? false) !== proxied ||
			first.ttl !== wanted.ttl
		) {
			await this.call("PUT", `/${first.id}`, wanted);
			log.info("node DNS record updated", { hostname, ipv4, proxied });
		}
	}

	/** Delete every A record of `hostname` that Alchemy made. */
	async remove(hostname: string): Promise<void> {
		for (const record of await this.records(hostname)) {
			await this.call("DELETE", `/${record.id}`).catch((error: unknown) => {
				// Deleted by someone else meanwhile counts as removed.
				if (!(error instanceof CloudflareDnsError && error.status === 404)) {
					throw error;
				}
			});
		}
		log.info("node DNS record removed", { hostname });
	}
}
