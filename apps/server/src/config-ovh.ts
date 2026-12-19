import { NODE_REGION_PATTERN } from "@alchemy/shared/nodes";

import {
	checkEnv as check,
	checkGatewaySources,
	SHA256_HEX,
	splitList,
	envText as text,
} from "./config-values";

/**
 * OVHcloud Public Cloud: one project the platform creates VMs in, for Ryu
 * nodes of the internal node API (provider `ovh`, next to Azure and
 * Hetzner) and for game servers with `PROVISIONER_DRIVER=ovh`. OVH stays
 * off unless its variables are set. Every name is listed here, in one
 * place; the self-hosting docs (configuration, "OVH") describe them.
 */

export const OVH_ENV = {
	agentBundleSha256: "OVH_AGENT_BUNDLE_SHA256",
	agentBundleUrl: "OVH_AGENT_BUNDLE_URL",
	applicationKey: "OVH_APPLICATION_KEY",
	applicationSecret: "OVH_APPLICATION_SECRET",
	consumerKey: "OVH_CONSUMER_KEY",
	endpoint: "OVH_ENDPOINT",
	image: "OVH_IMAGE",
	inboundSources: "OVH_NODE_INBOUND_SOURCES",
	nodeFlavor: "OVH_NODE_FLAVOR",
	nodeFlavors: "OVH_NODE_FLAVORS",
	nodeVolumeGb: "OVH_NODE_VOLUME_GB",
	projectId: "OVH_CLOUD_PROJECT_SERVICE",
	region: "OVH_REGION",
	regions: "OVH_REGIONS",
} as const;

/** Variables that must all be set for OVH to be configured. */
const REQUIRED = [
	"endpoint",
	"applicationKey",
	"applicationSecret",
	"consumerKey",
	"projectId",
	"region",
	"agentBundleUrl",
	"agentBundleSha256",
] as const;

/** The OVH API of each account region. */
export const OVH_API_URLS = {
	ca: "https://ca.api.ovh.com/1.0",
	eu: "https://eu.api.ovh.com/1.0",
	us: "https://api.us.ovhcloud.com/1.0",
} as const;
export type OvhEndpoint = keyof typeof OVH_API_URLS;

/** Default image of every VM (matched by name in the region's image list). */
export const DEFAULT_OVH_IMAGE = "Ubuntu 24.04";
/** Default flavor of a Ryu node (2 vCPU, 7 GB). */
export const DEFAULT_OVH_NODE_FLAVOR = "b2-7";
/** Default size of a node's volume. */
export const DEFAULT_OVH_NODE_VOLUME_GB = 10;
const MAX_VOLUME_GB = 1000;

export interface OvhConfig {
	/** sha256 (hex) the downloaded agent bundle must match. */
	agentBundleSha256: string;
	/** HTTPS URL of the agent Bun bundle (`agent.js`) the VMs download. */
	agentBundleUrl: string;
	applicationKey: string;
	applicationSecret: string;
	consumerKey: string;
	/** Which OVH API the account lives on. */
	endpoint: OvhEndpoint;
	/** Image name of every VM (`Ubuntu 24.04`). */
	image: string;
	/**
	 * IPv4 CIDRs of the gateway a node's ports are open to (nothing else
	 * reaches a node); empty: a node's ports are closed.
	 */
	inboundSources: readonly string[];
	/** Default flavor of a node (`b2-7`). */
	nodeFlavor: string;
	/** Flavors a node request may ask for (the default first). */
	nodeFlavors: readonly string[];
	/** Size of each node's volume, which keeps its data between a stop and a start. */
	nodeVolumeGb: number;
	/** The Public Cloud project id (`serviceName` in the API paths). */
	projectId: string;
	/**
	 * Default region, lowercase (`gra11`; the API gets it uppercase). Game
	 * servers of `PROVISIONER_DRIVER=ovh` live here: changing it while
	 * servers exist strands their volumes in the old region.
	 */
	region: string;
	/** Regions a node request may name (the default first). */
	regions: readonly string[];
}

/** An OVH flavor name (`b2-7`, `c3-8`, `d2-4`). */
const FLAVOR = /^[a-z][a-z0-9]{0,4}-\d{1,3}(?:-[a-z0-9]{1,8})?$/;
/** An OVH image name (`Ubuntu 24.04`). */
const IMAGE = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,62}$/;
/** A Public Cloud project id, safe in a URL path. */
const PROJECT_ID = /^[A-Za-z0-9-]{1,64}$/;
const DIGITS = /^\d+$/;

const isEndpoint = (value: string): value is OvhEndpoint =>
	Object.hasOwn(OVH_API_URLS, value);

const lowerList = (first: string, rest: string | null): string[] => [
	...new Set([first, ...splitList(rest).map((entry) => entry.toLowerCase())]),
];

/**
 * The OVH configuration, or null when no `OVH_*` variable is set. Throws
 * when only some are set or one is malformed (naming the variable, never
 * a value), so a typo fails the boot instead of the first VM.
 */
export function parseOvhConfig(env: Record<string, unknown>): OvhConfig | null {
	const value = (key: keyof typeof OVH_ENV) => text(env[OVH_ENV[key]]);
	const keys = Object.keys(OVH_ENV) as (keyof typeof OVH_ENV)[];
	if (keys.every((key) => value(key) === null)) {
		return null;
	}
	const missing = REQUIRED.filter((key) => value(key) === null);
	if (missing.length > 0) {
		throw new Error(
			`OVH is partly configured; also set ${missing.map((key) => OVH_ENV[key]).join(", ")}`
		);
	}
	const read = (key: (typeof REQUIRED)[number]) => value(key) as string;
	const endpoint = read("endpoint").toLowerCase();
	check(isEndpoint(endpoint), OVH_ENV.endpoint, "must be eu, ca or us");
	const region = read("region").toLowerCase();
	const nodeFlavor = (
		value("nodeFlavor") ?? DEFAULT_OVH_NODE_FLAVOR
	).toLowerCase();
	const volumeGb = value("nodeVolumeGb") ?? String(DEFAULT_OVH_NODE_VOLUME_GB);
	const config: OvhConfig = {
		agentBundleSha256: read("agentBundleSha256").toLowerCase(),
		agentBundleUrl: read("agentBundleUrl"),
		applicationKey: read("applicationKey"),
		applicationSecret: read("applicationSecret"),
		consumerKey: read("consumerKey"),
		endpoint: endpoint as OvhEndpoint,
		image: value("image") ?? DEFAULT_OVH_IMAGE,
		inboundSources: splitList(value("inboundSources")),
		nodeFlavor,
		nodeFlavors: lowerList(nodeFlavor, value("nodeFlavors")),
		nodeVolumeGb: Number(volumeGb),
		projectId: read("projectId"),
		region,
		regions: lowerList(region, value("regions")),
	};
	check(
		PROJECT_ID.test(config.projectId),
		OVH_ENV.projectId,
		"must be the Public Cloud project id (letters, digits and dashes)"
	);
	for (const entry of config.regions) {
		check(
			NODE_REGION_PATTERN.test(entry),
			`${OVH_ENV.region} / ${OVH_ENV.regions}`,
			`has "${entry}", not an OVH region such as "GRA11"`
		);
	}
	for (const entry of config.nodeFlavors) {
		check(
			FLAVOR.test(entry),
			`${OVH_ENV.nodeFlavor} / ${OVH_ENV.nodeFlavors}`,
			`has "${entry}", not an OVH flavor such as "b2-7"`
		);
	}
	check(
		IMAGE.test(config.image),
		OVH_ENV.image,
		'must be an image name such as "Ubuntu 24.04"'
	);
	check(
		DIGITS.test(volumeGb) &&
			config.nodeVolumeGb >= DEFAULT_OVH_NODE_VOLUME_GB &&
			config.nodeVolumeGb <= MAX_VOLUME_GB,
		OVH_ENV.nodeVolumeGb,
		`must be a whole number of GB from ${DEFAULT_OVH_NODE_VOLUME_GB} to ${MAX_VOLUME_GB}`
	);
	checkGatewaySources(config.inboundSources, OVH_ENV.inboundSources);
	check(
		config.agentBundleUrl.startsWith("https://"),
		OVH_ENV.agentBundleUrl,
		"must be an https:// URL"
	);
	check(
		SHA256_HEX.test(config.agentBundleSha256),
		OVH_ENV.agentBundleSha256,
		"must be 64 hex digits"
	);
	return config;
}

/** Issue #99: the switch of OVH VPS as a Value stock source. */
export const VALUE_OVH_ENV = "VALUE_OVH_ENABLED";

const ON = new Set(["1", "true", "yes", "on"]);
const OFF = new Set(["0", "false", "no", "off"]);

/**
 * `VALUE_OVH_ENABLED`: OVH VPS as a Value stock source (issue #99). Off
 * unless set to an on value: OVH bills outside the Azure credit. Even on,
 * only OVH's public stock answer is read. Anything else fails the boot.
 */
export function parseValueOvhEnabled(env: Record<string, unknown>): boolean {
	const value = text(env[VALUE_OVH_ENV])?.toLowerCase() ?? null;
	if (value === null || OFF.has(value)) {
		return false;
	}
	check(ON.has(value), VALUE_OVH_ENV, "must be 1 or 0 (it is off by default)");
	return true;
}

/** `PROVISIONER_DRIVER=ovh` has its OVH settings. */
export function assertOvhConfig(config: {
	ovh: OvhConfig | null;
	provisionerDriver: string;
}): void {
	if (config.provisionerDriver === "ovh" && !config.ovh) {
		throw new Error('OVH_* is required when PROVISIONER_DRIVER="ovh"');
	}
}
