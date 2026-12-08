import {
	AZURE_REGION_PATTERN,
	AZURE_VM_SIZE_PATTERN,
	IPV4_CIDR,
} from "@alchemy/shared/nodes";

import { blank, splitList } from "./config-values";

/** An env value as trimmed text (coerced numbers included); null when unset or blank. */
const text = (value: unknown): string | null =>
	value === undefined || value === null ? null : blank(String(value));

/**
 * Azure configuration of the provisioner (`PROVISIONER_DRIVER=azure` for
 * game servers, and the Ryu nodes of the internal node API). Every Azure
 * name the API reads is listed here, in one place; the self-hosting docs
 * (configuration, "Azure nodes") describe them.
 */

/** The service principal and the place nodes are created in. */
export const AZURE_ENV = {
	agentBundleSha256: "AZURE_AGENT_BUNDLE_SHA256",
	agentBundleUrl: "AZURE_AGENT_BUNDLE_URL",
	clientId: "AZURE_CLIENT_ID",
	clientSecret: "AZURE_CLIENT_SECRET",
	image: "AZURE_VM_IMAGE",
	location: "AZURE_LOCATION",
	nodeInboundSources: "AZURE_NODE_INBOUND_SOURCES",
	resourceGroup: "AZURE_RESOURCE_GROUP",
	sizes: "AZURE_VM_SIZES",
	subnetId: "AZURE_SUBNET_ID",
	subscriptionId: "AZURE_SUBSCRIPTION_ID",
	tenantId: "AZURE_TENANT_ID",
	vmSize: "AZURE_VM_SIZE",
} as const;

/** Variables that must all be set for Azure to be configured. */
const REQUIRED = [
	"tenantId",
	"clientId",
	"clientSecret",
	"subscriptionId",
	"resourceGroup",
	"location",
	"subnetId",
	"vmSize",
	"agentBundleUrl",
	"agentBundleSha256",
] as const;

/** Marketplace image of every node: Ubuntu 24.04 LTS (`publisher:offer:sku:version`). */
export const DEFAULT_AZURE_IMAGE = "Canonical:ubuntu-24_04-lts:server:latest";

export interface AzureImage {
	offer: string;
	publisher: string;
	sku: string;
	version: string;
}

export interface AzureConfig {
	/** sha256 (hex) the downloaded agent bundle must match. */
	agentBundleSha256: string;
	/** HTTPS URL of the agent Bun bundle (`agent.js`) the VMs download. */
	agentBundleUrl: string;
	clientId: string;
	clientSecret: string;
	image: AzureImage;
	/** Region of every node (`southeastasia`). */
	location: string;
	/**
	 * IPv4 CIDRs of the gateway a Ryu node's ports are open to (nothing
	 * else reaches a Ryu node); empty: a Ryu node has no inbound rule.
	 */
	nodeInboundSources: readonly string[];
	resourceGroup: string;
	/** Sizes a node request may ask for (the default size included). */
	sizes: readonly string[];
	/** Resource id of the subnet the node NICs join. */
	subnetId: string;
	subscriptionId: string;
	tenantId: string;
	/** Default VM size (game servers, and requests that name none). */
	vmSize: string;
}

const SUBNET_ID =
	/^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.Network\/virtualNetworks\/[\w.-]{2,64}\/subnets\/[\w.-]{1,80}$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const RESOURCE_GROUP = /^[\w.()-]{1,90}$/;
const IMAGE_PART = /^[A-Za-z0-9._-]{1,64}$/;

function parseImage(value: string): AzureImage {
	const parts = value.split(":");
	if (parts.length !== 4 || !parts.every((part) => IMAGE_PART.test(part))) {
		throw new Error(
			`${AZURE_ENV.image} must be "publisher:offer:sku:version", got "${value}"`
		);
	}
	const [publisher, offer, sku, version] = parts as [
		string,
		string,
		string,
		string,
	];
	return { offer, publisher, sku, version };
}

function check(ok: boolean, name: string, rule: string): void {
	if (!ok) {
		throw new Error(`${name} ${rule}`);
	}
}

/**
 * The Azure configuration, or null when no `AZURE_*` variable is set.
 * Throws when only some are set or one is malformed, so a typo fails the
 * boot instead of the first node.
 */
export function parseAzureConfig(
	env: Record<string, unknown>
): AzureConfig | null {
	const value = (key: keyof typeof AZURE_ENV) => text(env[AZURE_ENV[key]]);
	const set = (Object.keys(AZURE_ENV) as (keyof typeof AZURE_ENV)[]).filter(
		(key) => value(key) !== null
	);
	if (set.length === 0) {
		return null;
	}
	const missing = REQUIRED.filter((key) => value(key) === null);
	if (missing.length > 0) {
		throw new Error(
			`Azure is partly configured; also set ${missing.map((key) => AZURE_ENV[key]).join(", ")}`
		);
	}
	const read = (key: (typeof REQUIRED)[number]) => value(key) as string;
	const config: AzureConfig = {
		agentBundleSha256: read("agentBundleSha256").toLowerCase(),
		agentBundleUrl: read("agentBundleUrl"),
		clientId: read("clientId"),
		clientSecret: read("clientSecret"),
		image: parseImage(value("image") ?? DEFAULT_AZURE_IMAGE),
		location: read("location").toLowerCase(),
		nodeInboundSources: splitList(text(env[AZURE_ENV.nodeInboundSources])),
		resourceGroup: read("resourceGroup"),
		sizes: [],
		subnetId: read("subnetId"),
		subscriptionId: read("subscriptionId").toLowerCase(),
		tenantId: read("tenantId"),
		vmSize: read("vmSize"),
	};
	config.sizes = [
		...new Set([config.vmSize, ...splitList(text(env[AZURE_ENV.sizes]))]),
	];
	check(GUID.test(config.tenantId), AZURE_ENV.tenantId, "must be a GUID");
	check(GUID.test(config.clientId), AZURE_ENV.clientId, "must be a GUID");
	check(
		GUID.test(config.subscriptionId),
		AZURE_ENV.subscriptionId,
		"must be a GUID"
	);
	check(
		RESOURCE_GROUP.test(config.resourceGroup),
		AZURE_ENV.resourceGroup,
		"is not a resource group name"
	);
	check(
		AZURE_REGION_PATTERN.test(config.location),
		AZURE_ENV.location,
		'must be a region name such as "southeastasia"'
	);
	check(
		SUBNET_ID.test(config.subnetId),
		AZURE_ENV.subnetId,
		"must be a subnet resource id (/subscriptions/.../subnets/<name>)"
	);
	for (const size of config.sizes) {
		check(
			AZURE_VM_SIZE_PATTERN.test(size),
			`${AZURE_ENV.vmSize} / ${AZURE_ENV.sizes}`,
			`has an invalid size "${size}"`
		);
	}
	for (const source of config.nodeInboundSources) {
		check(
			IPV4_CIDR.test(source) && !source.endsWith("/0"),
			AZURE_ENV.nodeInboundSources,
			`has "${source}", not a gateway IPv4 address or CIDR (never /0)`
		);
	}
	check(
		config.agentBundleUrl.startsWith("https://"),
		AZURE_ENV.agentBundleUrl,
		"must be an https:// URL"
	);
	check(
		SHA256_HEX.test(config.agentBundleSha256),
		AZURE_ENV.agentBundleSha256,
		"must be 64 hex digits"
	);
	return config;
}

/** The internal node API (`/internal/nodes/v1`, Ryu). */
export interface NodeApiConfig {
	/** sha256 (hex) of each caller's API key, by service name. */
	keys: ReadonlyMap<string, string>;
	/** Live nodes one account of one service may hold. */
	maxPerAccount: number;
}

export const NODE_API_ENV = {
	keys: "NODE_API_KEYS",
	maxPerAccount: "NODE_API_MAX_PER_ACCOUNT",
} as const;

/** Default of `NODE_API_MAX_PER_ACCOUNT`. */
export const DEFAULT_NODES_PER_ACCOUNT = 3;

const SERVICE_NAME = /^[a-z][a-z0-9-]{1,31}$/;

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
	const rawMax = text(env[NODE_API_ENV.maxPerAccount]);
	const maxPerAccount =
		rawMax === null ? DEFAULT_NODES_PER_ACCOUNT : Number(rawMax);
	check(
		Number.isInteger(maxPerAccount) && maxPerAccount >= 1,
		NODE_API_ENV.maxPerAccount,
		"must be a whole number of at least 1"
	);
	return { keys, maxPerAccount };
}

/** The Azure settings the rest of the config depends on are present. */
export function assertAzureConfig(config: {
	azure: AzureConfig | null;
	nodeApi: NodeApiConfig | null;
	provisionerDriver: string;
}): void {
	if (config.provisionerDriver === "azure" && !config.azure) {
		throw new Error('AZURE_* is required when PROVISIONER_DRIVER="azure"');
	}
	if (config.nodeApi && !config.azure) {
		throw new Error("NODE_API_KEYS needs Azure (AZURE_*) to create nodes");
	}
}
