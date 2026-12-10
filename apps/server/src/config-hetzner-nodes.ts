import { IPV4_CIDR } from "@alchemy/shared/nodes";

import {
	checkEnv as check,
	SHA256_HEX,
	splitList,
	envText as text,
} from "./config-values";

/**
 * Hetzner configuration of the Ryu nodes of the internal node API (the
 * second node provider next to Azure, config-azure.ts). Its own project
 * token, so nodes never share an API budget or a project with the game
 * servers (`HCLOUD_TOKEN`). Every name is listed here, in one place; the
 * self-hosting docs (configuration, "Hetzner nodes") describe them.
 */

export const HETZNER_NODE_ENV = {
	agentBundleSha256: "NODE_HETZNER_AGENT_BUNDLE_SHA256",
	agentBundleUrl: "NODE_HETZNER_AGENT_BUNDLE_URL",
	image: "NODE_HETZNER_IMAGE",
	inboundSources: "NODE_HETZNER_INBOUND_SOURCES",
	location: "NODE_HETZNER_LOCATION",
	locations: "NODE_HETZNER_LOCATIONS",
	serverType: "NODE_HETZNER_SERVER_TYPE",
	serverTypes: "NODE_HETZNER_SERVER_TYPES",
	token: "NODE_HETZNER_TOKEN",
	volumeGb: "NODE_HETZNER_VOLUME_GB",
} as const;

/** Variables that must all be set for Hetzner nodes to be configured. */
const REQUIRED = [
	"token",
	"location",
	"serverType",
	"agentBundleUrl",
	"agentBundleSha256",
] as const;

/** Default image of every node server. */
export const DEFAULT_HETZNER_NODE_IMAGE = "ubuntu-24.04";
/** Default size of a node's Volume (Hetzner's minimum). */
export const DEFAULT_HETZNER_NODE_VOLUME_GB = 10;
const MAX_VOLUME_GB = 1000;

export interface HetznerNodeConfig {
	/** sha256 (hex) the downloaded agent bundle must match. */
	agentBundleSha256: string;
	/** HTTPS URL of the agent Bun bundle (`agent.js`) the servers download. */
	agentBundleUrl: string;
	/** Image name of every node server (`ubuntu-24.04`). */
	image: string;
	/**
	 * IPv4 CIDRs of the gateway a node's ports are open to (nothing else
	 * reaches a node); empty: a node has no inbound rule at all.
	 */
	inboundSources: readonly string[];
	/** Default location (`nbg1`). */
	location: string;
	/** Locations a node request may name (the default first). */
	locations: readonly string[];
	/** Default server type (`cx22`). */
	serverType: string;
	/** Server types a node request may ask for (the default first). */
	serverTypes: readonly string[];
	/** API token of the Hetzner project the nodes live in. */
	token: string;
	/** Size of each node's Volume, which keeps its data between a stop and a start. */
	volumeGb: number;
}

/** A Hetzner location name (`nbg1`, `fsn1`, `hel1`, `ash`, `hil`, `sin`). */
const LOCATION = /^[a-z]{3}\d?$/;
/** A Hetzner server type name (`cx22`, `cpx11`, `cax11`, `ccx13`). */
const SERVER_TYPE = /^[a-z]{2,4}\d{1,3}$/;
/** A Hetzner image name (`ubuntu-24.04`). */
const IMAGE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const DIGITS = /^\d+$/;

/**
 * The Hetzner node configuration, or null when no `NODE_HETZNER_*`
 * variable is set. Throws when only some are set or one is malformed, so a
 * typo fails the boot instead of the first node.
 */
export function parseHetznerNodeConfig(
	env: Record<string, unknown>
): HetznerNodeConfig | null {
	const value = (key: keyof typeof HETZNER_NODE_ENV) =>
		text(env[HETZNER_NODE_ENV[key]]);
	const keys = Object.keys(
		HETZNER_NODE_ENV
	) as (keyof typeof HETZNER_NODE_ENV)[];
	if (keys.every((key) => value(key) === null)) {
		return null;
	}
	const missing = REQUIRED.filter((key) => value(key) === null);
	if (missing.length > 0) {
		throw new Error(
			`Hetzner nodes are partly configured; also set ${missing.map((key) => HETZNER_NODE_ENV[key]).join(", ")}`
		);
	}
	const read = (key: (typeof REQUIRED)[number]) => value(key) as string;
	const location = read("location").toLowerCase();
	const serverType = read("serverType").toLowerCase();
	const volumeGb = value("volumeGb") ?? String(DEFAULT_HETZNER_NODE_VOLUME_GB);
	const config: HetznerNodeConfig = {
		agentBundleSha256: read("agentBundleSha256").toLowerCase(),
		agentBundleUrl: read("agentBundleUrl"),
		image: value("image") ?? DEFAULT_HETZNER_NODE_IMAGE,
		inboundSources: splitList(value("inboundSources")),
		location,
		locations: [
			...new Set([
				location,
				...splitList(value("locations")).map((entry) => entry.toLowerCase()),
			]),
		],
		serverType,
		serverTypes: [
			...new Set([
				serverType,
				...splitList(value("serverTypes")).map((entry) => entry.toLowerCase()),
			]),
		],
		token: read("token"),
		volumeGb: Number(volumeGb),
	};
	for (const entry of config.locations) {
		check(
			LOCATION.test(entry),
			`${HETZNER_NODE_ENV.location} / ${HETZNER_NODE_ENV.locations}`,
			`has "${entry}", not a Hetzner location such as "nbg1"`
		);
	}
	for (const entry of config.serverTypes) {
		check(
			SERVER_TYPE.test(entry),
			`${HETZNER_NODE_ENV.serverType} / ${HETZNER_NODE_ENV.serverTypes}`,
			`has "${entry}", not a Hetzner server type such as "cx22"`
		);
	}
	check(
		IMAGE.test(config.image),
		HETZNER_NODE_ENV.image,
		'must be an image name such as "ubuntu-24.04"'
	);
	check(
		DIGITS.test(volumeGb) &&
			config.volumeGb >= DEFAULT_HETZNER_NODE_VOLUME_GB &&
			config.volumeGb <= MAX_VOLUME_GB,
		HETZNER_NODE_ENV.volumeGb,
		`must be a whole number of GB from ${DEFAULT_HETZNER_NODE_VOLUME_GB} to ${MAX_VOLUME_GB}`
	);
	for (const source of config.inboundSources) {
		check(
			IPV4_CIDR.test(source) && !source.endsWith("/0"),
			HETZNER_NODE_ENV.inboundSources,
			`has "${source}", not a gateway IPv4 address or CIDR (never /0)`
		);
	}
	check(
		config.agentBundleUrl.startsWith("https://"),
		HETZNER_NODE_ENV.agentBundleUrl,
		"must be an https:// URL"
	);
	check(
		SHA256_HEX.test(config.agentBundleSha256),
		HETZNER_NODE_ENV.agentBundleSha256,
		"must be 64 hex digits"
	);
	return config;
}
