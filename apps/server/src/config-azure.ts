import {
	AZURE_REGION_PATTERN,
	AZURE_VM_SIZE_PATTERN,
	IPV4_CIDR,
} from "@alchemy/shared/nodes";

import {
	checkEnv as check,
	SHA256_HEX,
	splitList,
	envText as text,
} from "./config-values";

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
	/** Dev only (refused in production): a loopback fake of ARM and Entra (`bun run dev:fake-azure`). */
	devArmUrl: "AZURE_DEV_ARM_URL",
	image: "AZURE_VM_IMAGE",
	imageArm64: "AZURE_VM_IMAGE_ARM64",
	location: "AZURE_LOCATION",
	nodeInboundSources: "AZURE_NODE_INBOUND_SOURCES",
	nodePublicIp: "AZURE_NODE_PUBLIC_IP",
	regions: "AZURE_REGIONS",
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

/** Marketplace image of every x64 node: Ubuntu 24.04 LTS (`publisher:offer:sku:version`). */
export const DEFAULT_AZURE_IMAGE = "Canonical:ubuntu-24_04-lts:server:latest";
/** Marketplace image of every Arm64 node (sizes such as `Standard_B2pts_v2`). */
export const DEFAULT_AZURE_IMAGE_ARM64 =
	"Canonical:ubuntu-24_04-lts:server-arm64:latest";

/**
 * Azure's size names mark an Arm64 processor with a lower-case `p` among
 * the feature letters after the vCPU count (`Standard_D2ps_v5`,
 * `Standard_B2pts_v2`, `Standard_E4-2pds_v5`).
 */
const SIZE_FEATURES = /^Standard_[A-Z]+\d+(?:-\d+)?([a-z]*)(?:_|$)/;
export const isArm64Size = (size: string): boolean =>
	SIZE_FEATURES.exec(size)?.[1]?.includes("p") ?? false;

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
	/** `AZURE_DEV_ARM_URL`: where ARM and Entra are faked (never in production); null = Azure itself. */
	devArmUrl: string | null;
	/** Image of x64 sizes. */
	image: AzureImage;
	/** Image of Arm64 sizes ({@link isArm64Size}). */
	imageArm64: AzureImage;
	/** Region of every node (`southeastasia`). */
	location: string;
	/**
	 * IPv4 CIDRs of the gateway a Ryu node's ports are open to (nothing
	 * else reaches a Ryu node); empty: a Ryu node has no inbound rule.
	 */
	nodeInboundSources: readonly string[];
	/**
	 * Whether a Ryu node gets its own static public IPv4 (default true).
	 * False: its NIC has none and outbound goes through the subnet's NAT
	 * gateway (which the operator must have attached). Game servers always
	 * get one: players reach them on it.
	 */
	nodePublicIp: boolean;
	/**
	 * Regions a node request may name, each with the subnet its NICs join;
	 * `location` with `subnetId` is always the first.
	 */
	regions: ReadonlyMap<string, string>;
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
const RESOURCE_GROUP = /^[\w.()-]{1,90}$/;
const IMAGE_PART = /^[A-Za-z0-9._-]{1,64}$/;
const LOOPBACK_URL = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;

function parseImage(value: string, name: string): AzureImage {
	const parts = value.split(":");
	if (parts.length !== 4 || !parts.every((part) => IMAGE_PART.test(part))) {
		throw new Error(
			`${name} must be "publisher:offer:sku:version", got "${value}"`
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
		devArmUrl: value("devArmUrl"),
		image: parseImage(value("image") ?? DEFAULT_AZURE_IMAGE, AZURE_ENV.image),
		imageArm64: parseImage(
			value("imageArm64") ?? DEFAULT_AZURE_IMAGE_ARM64,
			AZURE_ENV.imageArm64
		),
		location: read("location").toLowerCase(),
		nodeInboundSources: splitList(text(env[AZURE_ENV.nodeInboundSources])),
		nodePublicIp: value("nodePublicIp")?.toLowerCase() !== "false",
		regions: new Map(),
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
	config.regions = parseRegions(
		text(env[AZURE_ENV.regions]),
		config.location,
		config.subnetId
	);
	check(
		["true", "false", null].includes(
			value("nodePublicIp")?.toLowerCase() ?? null
		),
		AZURE_ENV.nodePublicIp,
		'must be "true" or "false"'
	);
	check(
		config.devArmUrl === null ||
			(LOOPBACK_URL.test(config.devArmUrl) &&
				text(env.NODE_ENV) !== "production"),
		AZURE_ENV.devArmUrl,
		"is a dev-only fake (http://127.0.0.1:<port>) and is refused when NODE_ENV=production"
	);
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

/**
 * `AZURE_REGIONS="<region>=<subnet id>,..."`: further regions a node may be
 * placed in, each with its own subnet (a NIC must join a subnet of the
 * VM's region). The default region (`AZURE_LOCATION`, `AZURE_SUBNET_ID`)
 * is always allowed.
 */
function parseRegions(
	raw: string | null,
	location: string,
	subnetId: string
): Map<string, string> {
	const regions = new Map([[location, subnetId]]);
	for (const entry of splitList(raw)) {
		const index = entry.indexOf("=");
		const region = entry.slice(0, index).trim().toLowerCase();
		const subnet = entry.slice(index + 1).trim();
		const known = regions.get(region);
		check(
			index > 0 &&
				AZURE_REGION_PATTERN.test(region) &&
				SUBNET_ID.test(subnet) &&
				(known === undefined || (region === location && known === subnet)),
			AZURE_ENV.regions,
			'entries are "<region>=<subnet resource id>", one per region'
		);
		regions.set(region, subnet);
	}
	return regions;
}

/** The image a VM of `size` boots: the Arm64 one for an Arm64 size. */
export const azureImageFor = (config: AzureConfig, size: string): AzureImage =>
	isArm64Size(size) ? config.imageArm64 : config.image;

/** `PROVISIONER_DRIVER=azure` has its Azure settings. */
export function assertAzureConfig(config: {
	azure: AzureConfig | null;
	provisionerDriver: string;
}): void {
	if (config.provisionerDriver === "azure" && !config.azure) {
		throw new Error('AZURE_* is required when PROVISIONER_DRIVER="azure"');
	}
}
