import {
	AZURE_REGION_PATTERN,
	AZURE_VM_SIZE_PATTERN,
} from "@alchemy/shared/nodes";

import { parseAzureResourceTags, parseAzureTagName } from "./config-azure-tags";
import {
	checkEnv as check,
	checkGatewaySources,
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
	allowedSizes: "AZURE_ALLOWED_VM_SIZES",
	clientId: "AZURE_CLIENT_ID",
	clientSecret: "AZURE_CLIENT_SECRET",
	/** Dev only (refused in production): a loopback fake of ARM and Entra (`bun run dev:fake-azure`). */
	devArmUrl: "AZURE_DEV_ARM_URL",
	/** Dev only (refused in production): "1", the explicit switch `AZURE_DEV_ARM_URL` needs. */
	devFake: "AZURE_DEV_FAKE",
	guardTag: "AZURE_GUARD_TAG",
	image: "AZURE_VM_IMAGE",
	imageArm64: "AZURE_VM_IMAGE_ARM64",
	location: "AZURE_LOCATION",
	maxNodes: "AZURE_MAX_NODES",
	nodeIdTag: "AZURE_NODE_ID_TAG",
	nodeInboundSources: "AZURE_NODE_INBOUND_SOURCES",
	nodeNsg: "AZURE_NODE_NSG",
	nodePublicIp: "AZURE_NODE_PUBLIC_IP",
	regions: "AZURE_REGIONS",
	resourceGroup: "AZURE_RESOURCE_GROUP",
	resourceTags: "AZURE_RESOURCE_TAGS",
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
] as const;

/** Default of `AZURE_MAX_NODES`. */
export const DEFAULT_AZURE_MAX_NODES = 10;
const AZURE_MAX_NODES_LIMIT = 10_000;
/** Default of `AZURE_GUARD_TAG`: the resource group tag the operator's cost guard sets. */
export const DEFAULT_AZURE_GUARD_TAG = "ryu-guard-state";
/**
 * Who filters a node's inbound traffic (`AZURE_NODE_NSG`). `subnet`: the
 * driver creates no network security group and attaches none; the
 * operator's NSG on the subnet decides what is reachable. `node`: the
 * driver creates one NSG per node (./nodes/nsg-rules.ts).
 */
export const AZURE_NODE_NSG_MODES = ["subnet", "node"] as const;
export type AzureNodeNsg = (typeof AZURE_NODE_NSG_MODES)[number];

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
	/**
	 * sha256 (hex) the downloaded agent bundle must match; null with
	 * `agentBundleUrl` (both or neither are set).
	 */
	agentBundleSha256: string | null;
	/**
	 * HTTPS URL of the agent Bun bundle (`agent.js`) the VMs download. Null:
	 * Ryu nodes and `PROVISIONER_DRIVER=azure` are refused, and admin servers
	 * download the bundle this API serves (`ADMIN_SERVERS_AGENT_API_URL`).
	 */
	agentBundleUrl: string | null;
	clientId: string;
	clientSecret: string;
	/** `AZURE_DEV_ARM_URL` (with `AZURE_DEV_FAKE=1`): where ARM and Entra are faked (never in production); null = Azure itself. */
	devArmUrl: string | null;
	/**
	 * Name of the resource group tag the cost guard sets (`AZURE_GUARD_TAG`).
	 * While its value is "stopped" nothing is created or started
	 * (./nodes/azure-guard.ts).
	 */
	guardTag: string;
	/** Image of x64 sizes. */
	image: AzureImage;
	/** Image of Arm64 sizes ({@link isArm64Size}). */
	imageArm64: AzureImage;
	/** Region of every node (`southeastasia`). */
	location: string;
	/** Live requested nodes Azure may hold, every service together (`AZURE_MAX_NODES`). */
	maxNodes: number;
	/** Tag name the driver sets to the node id on every resource (`AZURE_NODE_ID_TAG`); null: none. */
	nodeIdTag: string | null;
	/**
	 * IPv4 CIDRs of the gateway a Ryu node's ports are open to in its own
	 * NSG (`nodeNsg` "node" only; nothing else reaches a Ryu node); empty:
	 * a Ryu node has no inbound rule.
	 */
	nodeInboundSources: readonly string[];
	/** Whether each node gets its own NSG ({@link AzureNodeNsg}). */
	nodeNsg: AzureNodeNsg;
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
	/** The operator's tags on every resource the driver creates (`AZURE_RESOURCE_TAGS`). */
	resourceTags: Readonly<Record<string, string>>;
	/** Sizes a node request may ask for: `AZURE_VM_SIZE` and `AZURE_ALLOWED_VM_SIZES`. */
	sizes: readonly string[];
	/** Resource id of the subnet the node NICs join. */
	subnetId: string;
	subscriptionId: string;
	tenantId: string;
	/** Default VM size (game servers, and requests that name none). */
	vmSize: string;
}

const SUBNET_ID =
	/^\/subscriptions\/([0-9a-f-]{36})\/resourceGroups\/([\w.()-]{1,90})\/providers\/Microsoft\.Network\/virtualNetworks\/[\w.-]{2,64}\/subnets\/[\w.-]{1,80}$/i;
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
		agentBundleSha256: value("agentBundleSha256")?.toLowerCase() ?? null,
		agentBundleUrl: value("agentBundleUrl"),
		clientId: read("clientId"),
		clientSecret: read("clientSecret"),
		devArmUrl: value("devArmUrl"),
		guardTag: parseAzureTagName(
			value("guardTag") ?? DEFAULT_AZURE_GUARD_TAG,
			AZURE_ENV.guardTag
		),
		image: parseImage(value("image") ?? DEFAULT_AZURE_IMAGE, AZURE_ENV.image),
		imageArm64: parseImage(
			value("imageArm64") ?? DEFAULT_AZURE_IMAGE_ARM64,
			AZURE_ENV.imageArm64
		),
		location: read("location").toLowerCase(),
		maxNodes: maxNodes(value("maxNodes")),
		nodeIdTag: nodeIdTag(value("nodeIdTag")),
		nodeInboundSources: splitList(text(env[AZURE_ENV.nodeInboundSources])),
		nodeNsg: nodeNsg(value("nodeNsg")),
		nodePublicIp: value("nodePublicIp")?.toLowerCase() !== "false",
		regions: new Map(),
		resourceGroup: read("resourceGroup"),
		resourceTags: parseAzureResourceTags(
			value("resourceTags"),
			AZURE_ENV.resourceTags
		),
		sizes: [],
		subnetId: read("subnetId"),
		subscriptionId: read("subscriptionId").toLowerCase(),
		tenantId: read("tenantId"),
		vmSize: read("vmSize"),
	};
	config.sizes = [
		...new Set([config.vmSize, ...splitList(value("allowedSizes"))]),
	];
	const idTag = config.nodeIdTag?.toLowerCase();
	check(
		!Object.keys(config.resourceTags).some(
			(name) => name.toLowerCase() === idTag
		),
		AZURE_ENV.nodeIdTag,
		`names a tag that ${AZURE_ENV.resourceTags} also sets`
	);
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
			`${AZURE_ENV.vmSize} / ${AZURE_ENV.allowedSizes}`,
			`has an invalid size "${size}"`
		);
	}
	// Without a node NSG the sources would open nothing: say so at boot.
	check(
		config.nodeNsg === "node" || config.nodeInboundSources.length === 0,
		AZURE_ENV.nodeInboundSources,
		`does nothing with ${AZURE_ENV.nodeNsg}=subnet (the subnet's NSG decides what reaches a node); unset it or set ${AZURE_ENV.nodeNsg}=node`
	);
	checkGatewaySources(config.nodeInboundSources, AZURE_ENV.nodeInboundSources);
	config.regions = parseRegions(
		text(env[AZURE_ENV.regions]),
		config.location,
		config.subnetId
	);
	// The service principal is scoped to the one resource group: a NIC can
	// only join a subnet it may read there.
	for (const subnet of config.regions.values()) {
		check(
			subnetInGroup(subnet, config),
			subnet === config.subnetId ? AZURE_ENV.subnetId : AZURE_ENV.regions,
			`must name a subnet in ${AZURE_ENV.subscriptionId} and ${AZURE_ENV.resourceGroup} (every Azure call stays inside that resource group)`
		);
	}
	check(
		["true", "false", null].includes(
			value("nodePublicIp")?.toLowerCase() ?? null
		),
		AZURE_ENV.nodePublicIp,
		'must be "true" or "false"'
	);
	checkDevFake(value("devFake"), config.devArmUrl, text(env.NODE_ENV));
	checkAgentBundle(config);
	return config;
}

/** The agent bundle is optional, but both of its variables go together. */
function checkAgentBundle(
	config: Pick<AzureConfig, "agentBundleSha256" | "agentBundleUrl">
): void {
	const { agentBundleSha256: sha256, agentBundleUrl: url } = config;
	check(
		(url === null) === (sha256 === null),
		url === null ? AZURE_ENV.agentBundleUrl : AZURE_ENV.agentBundleSha256,
		`goes with ${url === null ? AZURE_ENV.agentBundleSha256 : AZURE_ENV.agentBundleUrl}: set both or neither`
	);
	check(
		url === null || url.startsWith("https://"),
		AZURE_ENV.agentBundleUrl,
		"must be an https:// URL"
	);
	check(
		sha256 === null || SHA256_HEX.test(sha256),
		AZURE_ENV.agentBundleSha256,
		"must be 64 hex digits"
	);
}

/** Whether the subnet id sits in the config's subscription and resource group. */
function subnetInGroup(
	subnetId: string,
	config: Pick<AzureConfig, "resourceGroup" | "subscriptionId">
): boolean {
	const match = SUBNET_ID.exec(subnetId);
	return (
		match?.[1]?.toLowerCase() === config.subscriptionId &&
		match[2]?.toLowerCase() === config.resourceGroup.toLowerCase()
	);
}

/**
 * `AZURE_DEV_ARM_URL` sends every ARM and Entra call (the client secret
 * included) to a fake, so it takes an explicit switch as well
 * (`AZURE_DEV_FAKE=1`, which `bun run dev:fake-azure` prints with it), a
 * loopback URL, and never NODE_ENV=production. Either name without the
 * other fails the boot.
 */
function checkDevFake(
	devFake: string | null,
	devArmUrl: string | null,
	nodeEnv: string | null
): void {
	if (devFake === null && devArmUrl === null) {
		return;
	}
	check(
		nodeEnv !== "production",
		devArmUrl === null ? AZURE_ENV.devFake : AZURE_ENV.devArmUrl,
		"is dev only and refused when NODE_ENV=production"
	);
	check(
		devArmUrl !== null,
		AZURE_ENV.devFake,
		`does nothing without ${AZURE_ENV.devArmUrl}; unset it`
	);
	check(
		devFake === "1",
		AZURE_ENV.devFake,
		`must be "1" to use ${AZURE_ENV.devArmUrl} (the dev fake's explicit switch)`
	);
	check(
		LOOPBACK_URL.test(devArmUrl ?? ""),
		AZURE_ENV.devArmUrl,
		"must be the loopback URL of the dev fake (http://127.0.0.1:<port>)"
	);
}

function maxNodes(raw: string | null): number {
	const value = raw === null ? DEFAULT_AZURE_MAX_NODES : Number(raw);
	check(
		Number.isInteger(value) && value >= 1 && value <= AZURE_MAX_NODES_LIMIT,
		AZURE_ENV.maxNodes,
		`must be a whole number from 1 to ${AZURE_MAX_NODES_LIMIT}`
	);
	return value;
}

function nodeNsg(raw: string | null): AzureNodeNsg {
	const mode = (raw?.toLowerCase() ?? "subnet") as AzureNodeNsg;
	check(
		AZURE_NODE_NSG_MODES.includes(mode),
		AZURE_ENV.nodeNsg,
		`must be one of ${AZURE_NODE_NSG_MODES.join(", ")}`
	);
	return mode;
}

const nodeIdTag = (raw: string | null): string | null =>
	raw === null ? null : parseAzureTagName(raw, AZURE_ENV.nodeIdTag);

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
	if (config.provisionerDriver === "azure" && !config.azure?.agentBundleUrl) {
		throw new Error(
			`${AZURE_ENV.agentBundleUrl} and ${AZURE_ENV.agentBundleSha256} are required when PROVISIONER_DRIVER="azure"`
		);
	}
}

/** The operator-hosted agent bundle of the Azure config; null when unset. */
export const azureAgentBundle = (
	azure: Pick<AzureConfig, "agentBundleSha256" | "agentBundleUrl">
): { sha256: string; url: string } | null =>
	azure.agentBundleUrl && azure.agentBundleSha256
		? { sha256: azure.agentBundleSha256, url: azure.agentBundleUrl }
		: null;
