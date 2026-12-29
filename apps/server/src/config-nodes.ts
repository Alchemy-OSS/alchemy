import type { NodeLimits } from "@alchemy/shared/nodes";

import {
	type AdminServersConfig,
	parseAdminServersConfig,
} from "./config-admin-servers";
import {
	type AzureConfig,
	assertAzureConfig,
	parseAzureConfig,
} from "./config-azure";
import { parseCustomImagesEnabled } from "./config-custom-images";
import {
	type HetznerNodeConfig,
	parseHetznerNodeConfig,
} from "./config-hetzner-nodes";
import {
	assertNodeHttpsConfig,
	type NodeHttpsConfig,
	parseNodeHttpsConfig,
} from "./config-node-https";
import {
	assertOvhConfig,
	type OvhConfig,
	parseOvhConfig,
	parseValueOvhEnabled,
} from "./config-ovh";
import {
	type PaidHetznerConfig,
	type PaidOvhConfig,
	parsePaidHetznerConfig,
	parsePaidOvhConfig,
} from "./config-paid-hosts";
import { parsePreviewFeatures } from "./config-preview";
import { parsePublicFiles } from "./config-public-files";
import {
	checkEnv as check,
	SHA256_HEX,
	splitList,
	envText as text,
} from "./config-values";
import type { PublicFilesS3Config } from "./services/public-files/s3";

/** The internal node API (`/internal/nodes/v1`, Ryu). */
export interface NodeApiConfig {
	/** sha256 (hex) of each caller's API key, by service name. */
	keys: ReadonlyMap<string, string>;
	/** Upper bounds (and defaults) of a workload's caps. */
	limitMax: NodeLimits;
	/** Live nodes of one service: its own entry, else the default. */
	maxLive: { byService: ReadonlyMap<string, number>; fallback: number };
	/** Live nodes one account of one service may hold. */
	maxPerAccount: number;
	/** A workload not healthy this long after its VM is up (or its image changed) fails the node. */
	workloadDeadlineMs: number;
}

export const NODE_API_ENV = {
	keys: "NODE_API_KEYS",
	limitCpuPercent: "NODE_LIMIT_MAX_CPU_PERCENT",
	limitEgressGbPerMonth: "NODE_LIMIT_MAX_EGRESS_GB_PER_MONTH",
	limitEgressMbps: "NODE_LIMIT_MAX_EGRESS_MBPS",
	limitMemoryMb: "NODE_LIMIT_MAX_MEMORY_MB",
	maxLive: "NODE_API_MAX_LIVE",
	maxPerAccount: "NODE_API_MAX_PER_ACCOUNT",
	workloadDeadlineMinutes: "NODE_WORKLOAD_DEADLINE_MINUTES",
} as const;

/** Default of `NODE_API_MAX_PER_ACCOUNT`. */
export const DEFAULT_NODES_PER_ACCOUNT = 3;
/** Default of `NODE_API_MAX_LIVE` (every service). */
export const DEFAULT_NODES_PER_SERVICE = 20;
/** Default of `NODE_WORKLOAD_DEADLINE_MINUTES`. */
export const DEFAULT_WORKLOAD_DEADLINE_MINUTES = 15;
/**
 * Defaults of `NODE_LIMIT_MAX_*`: a whole small VM's CPU, 768 MB (a 1 GiB
 * B-series VM keeps the rest for the OS, Docker and the agent), 50 Mbit/s
 * and 20 GB a month (five nodes stay inside the subscription's 100 free GB).
 */
export const DEFAULT_LIMIT_MAX: NodeLimits = {
	cpuPercent: 100,
	egressGbPerMonth: 20,
	egressMbps: 50,
	memoryMb: 768,
};

const SERVICE_NAME = /^[a-z][a-z0-9-]{1,31}$/;

/** A whole number in [min, max] from the env, or the fallback when unset. */
function whole(
	env: Record<string, unknown>,
	name: string,
	fallback: number,
	min: number,
	max: number
): number {
	const raw = text(env[name]);
	const value = raw === null ? fallback : Number(raw);
	check(
		Number.isInteger(value) && value >= min && value <= max,
		name,
		`must be a whole number from ${min} to ${max}`
	);
	return value;
}

/** `NODE_API_MAX_LIVE`: `"<n>"` for every service, `"<service>=<n>"` entries for one. */
function parseMaxLive(raw: string | null): NodeApiConfig["maxLive"] {
	const byService = new Map<string, number>();
	let fallback = DEFAULT_NODES_PER_SERVICE;
	for (const entry of splitList(raw)) {
		const [first, second, ...rest] = entry.split("=");
		const count = Number(second ?? first);
		check(
			rest.length === 0 &&
				Number.isInteger(count) &&
				count >= 1 &&
				count <= 10_000 &&
				(second === undefined || SERVICE_NAME.test(first ?? "")),
			NODE_API_ENV.maxLive,
			'entries are "<n>" (every service) or "<service>=<n>", n from 1 to 10000'
		);
		if (second === undefined) {
			fallback = count;
		} else {
			byService.set(first as string, count);
		}
	}
	return { byService, fallback };
}

/** The live-node cap of one service. */
export const maxLiveOf = (api: NodeApiConfig, service: string): number =>
	api.maxLive.byService.get(service) ?? api.maxLive.fallback;

/**
 * `NODE_API_KEYS="<service>=<sha256 hex of its key>,..."` (only hashes in
 * the environment). Null when unset: the routes are not mounted.
 */
export function parseNodeApiConfig(
	env: Record<string, unknown>
): NodeApiConfig | null {
	const entries = splitList(text(env[NODE_API_ENV.keys]));
	if (entries.length === 0) {
		return null;
	}
	const keys = new Map<string, string>();
	for (const entry of entries) {
		const [service, hash, ...rest] = entry.split("=");
		if (
			!(
				service &&
				hash &&
				rest.length === 0 &&
				SERVICE_NAME.test(service) &&
				SHA256_HEX.test(hash.toLowerCase())
			) ||
			keys.has(service)
		) {
			throw new Error(
				`${NODE_API_ENV.keys} entries are "<service>=<sha256 hex>", one per service`
			);
		}
		keys.set(service, hash.toLowerCase());
	}
	const limitMax: NodeLimits = {
		cpuPercent: whole(
			env,
			NODE_API_ENV.limitCpuPercent,
			DEFAULT_LIMIT_MAX.cpuPercent,
			1,
			100
		),
		egressGbPerMonth: whole(
			env,
			NODE_API_ENV.limitEgressGbPerMonth,
			DEFAULT_LIMIT_MAX.egressGbPerMonth,
			1,
			100_000
		),
		egressMbps: whole(
			env,
			NODE_API_ENV.limitEgressMbps,
			DEFAULT_LIMIT_MAX.egressMbps,
			1,
			10_000
		),
		memoryMb: whole(
			env,
			NODE_API_ENV.limitMemoryMb,
			DEFAULT_LIMIT_MAX.memoryMb,
			64,
			1_048_576
		),
	};
	return {
		keys,
		limitMax,
		maxLive: parseMaxLive(text(env[NODE_API_ENV.maxLive])),
		maxPerAccount: whole(
			env,
			NODE_API_ENV.maxPerAccount,
			DEFAULT_NODES_PER_ACCOUNT,
			1,
			1000
		),
		workloadDeadlineMs:
			whole(
				env,
				NODE_API_ENV.workloadDeadlineMinutes,
				DEFAULT_WORKLOAD_DEADLINE_MINUTES,
				1,
				240
			) * 60_000,
	};
}

/**
 * The internal node API needs at least one node provider to create nodes
 * on (Azure, `AZURE_*`; Hetzner, `NODE_HETZNER_*`; or OVH, `OVH_*`).
 */
export function assertNodeApiConfig(config: {
	azure: unknown;
	hetznerNodes: unknown;
	nodeApi: NodeApiConfig | null;
	ovh?: unknown;
}): void {
	if (config.nodeApi && !(config.azure || config.hetznerNodes || config.ovh)) {
		throw new Error(
			"NODE_API_KEYS needs a node provider to create nodes on (AZURE_*, NODE_HETZNER_* or OVH_*)"
		);
	}
}

/**
 * Config of requested nodes: the clouds they can live on (Azure,
 * config-azure.ts; Hetzner, config-hetzner-nodes.ts; OVH, config-ovh.ts),
 * the internal node API that requests them and their HTTPS names
 * (config-node-https.ts).
 */
export interface NodeConfig {
	/** ADMIN_SERVERS_* / ADMIN_HETZNER_* (config-admin-servers.ts): complimentary servers. */
	adminServers: AdminServersConfig;
	/** AZURE_* (config-azure.ts); null when Azure is not configured. */
	azure: AzureConfig | null;
	/**
	 * CUSTOM_IMAGES_ENABLED (config-custom-images.ts, issue #24): customers
	 * may run their own container images. Absent or false: off.
	 */
	customImages?: boolean;
	/** NODE_HETZNER_* (config-hetzner-nodes.ts); null when Hetzner nodes are not configured. */
	hetznerNodes: HetznerNodeConfig | null;
	/** NODE_API_KEYS; null: the internal node API is off. */
	nodeApi: NodeApiConfig | null;
	/** NODE_HTTPS_* (config-node-https.ts); null: nodes get no HTTPS name. */
	nodeHttps: NodeHttpsConfig | null;
	/** OVH_* (config-ovh.ts); null when OVH is not configured. */
	ovh: OvhConfig | null;
	/**
	 * PAID_HETZNER_* (config-paid-hosts.ts, issue #115): paid EU servers on
	 * Hetzner Cloud. Null or absent: off.
	 */
	paidHetzner?: PaidHetznerConfig | null;
	/**
	 * PAID_OVH_* (config-paid-hosts.ts, issue #116): paid servers on monthly
	 * OVH VPS. Null or absent: off.
	 */
	paidOvh?: PaidOvhConfig | null;
	/**
	 * PREVIEW_FEATURES (config-preview.ts): finished but hidden features work
	 * on complimentary servers. Absent or false: off.
	 */
	previewFeatures?: boolean;
	/** PUBLIC_FILES_S3_* (config-public-files.ts, issue #81). Null or absent: no bucket. */
	publicFiles?: PublicFilesS3Config | null;
	/**
	 * VALUE_OVH_ENABLED (config-ovh.ts, issue #99): OVH VPS as a read-only
	 * Value stock source. Absent or false: off.
	 */
	valueOvh?: boolean;
}

export function parseNodeConfig(env: Record<string, unknown>): NodeConfig {
	return {
		adminServers: parseAdminServersConfig(env),
		azure: parseAzureConfig(env),
		customImages: parseCustomImagesEnabled(env),
		hetznerNodes: parseHetznerNodeConfig(env),
		nodeApi: parseNodeApiConfig(env),
		nodeHttps: parseNodeHttpsConfig(env),
		ovh: parseOvhConfig(env),
		paidHetzner: parsePaidHetznerConfig(env),
		paidOvh: parsePaidOvhConfig(env),
		previewFeatures: parsePreviewFeatures(env),
		publicFiles: parsePublicFiles(env),
		valueOvh: parseValueOvhEnabled(env),
	};
}

/** Cross-checks of the node config against the provisioner's driver. */
export function assertNodeConfig(
	config: NodeConfig & { provisionerDriver: string }
): void {
	assertAzureConfig(config);
	assertOvhConfig(config);
	assertNodeApiConfig(config);
	assertNodeHttpsConfig(config);
}
