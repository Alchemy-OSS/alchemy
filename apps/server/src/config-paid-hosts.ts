import { EU_LOCATIONS } from "@alchemy/shared/locations";
import { OVH_VPS_DATACENTER_CODES } from "@alchemy/shared/paid-hosts";

import {
	DEFAULT_OVH_IMAGE,
	OVH_API_URLS,
	type OvhEndpoint,
} from "./config-ovh";
import { checkEnv as check, splitList, envText as text } from "./config-values";

/**
 * Issue #115: paid always-on servers in the EU on Hetzner Cloud CX
 * servers, created only by the deploy job a cleared payment queues. On
 * when `PAID_HETZNER_TOKEN` is set (its own project, never `HCLOUD_TOKEN`)
 * unless `PAID_HETZNER_ENABLED` is "0". Every name the API reads for it is
 * listed here; the self-hosting docs (configuration) describe them.
 */

export const PAID_HETZNER_ENV = {
	enabled: "PAID_HETZNER_ENABLED",
	image: "PAID_HETZNER_IMAGE",
	locations: "PAID_HETZNER_LOCATIONS",
	token: "PAID_HETZNER_TOKEN",
} as const;

export const DEFAULT_PAID_HETZNER_IMAGE = "ubuntu-24.04";

export interface PaidHetznerConfig {
	/** Image of every server (`ubuntu-24.04`). */
	image: string;
	/** EU locations paid servers may be placed in, in order of preference. */
	locations: readonly string[];
	/** Project token (`PAID_HETZNER_TOKEN`). */
	token: string;
}

/** A Hetzner image name (`ubuntu-24.04`). */
const IMAGE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/** Null (off) without `PAID_HETZNER_TOKEN`, or with `PAID_HETZNER_ENABLED=0`. */
export function parsePaidHetznerConfig(
	env: Record<string, unknown>
): PaidHetznerConfig | null {
	const enabled = text(env[PAID_HETZNER_ENV.enabled]);
	check(
		enabled === null || enabled === "0" || enabled === "1",
		PAID_HETZNER_ENV.enabled,
		'must be "1" (on) or "0" (off)'
	);
	const token = text(env[PAID_HETZNER_ENV.token]);
	if (enabled === "0" || !token) {
		return null;
	}
	const listed = splitList(text(env[PAID_HETZNER_ENV.locations])).map(
		(location) => location.toLowerCase()
	);
	const locations = listed.length > 0 ? [...new Set(listed)] : EU_LOCATIONS;
	check(
		locations.every((location) =>
			(EU_LOCATIONS as readonly string[]).includes(location)
		),
		PAID_HETZNER_ENV.locations,
		`must be EU Hetzner locations among ${EU_LOCATIONS.join(", ")}`
	);
	const image = text(env[PAID_HETZNER_ENV.image]) ?? DEFAULT_PAID_HETZNER_IMAGE;
	check(
		IMAGE.test(image),
		PAID_HETZNER_ENV.image,
		'must be a Hetzner image name such as "ubuntu-24.04"'
	);
	return { image, locations: [...locations], token };
}

/**
 * Issue #116: paid always-on servers on OVH VPS (monthly), ordered through
 * the OVH order API only by the deploy job a cleared payment queues: every
 * plan outside the EU, and EU plans when Hetzner has no stock. On when the
 * three API keys and the install SSH key are set, unless
 * `PAID_OVH_ENABLED` is "0".
 */
export const PAID_OVH_ENV = {
	applicationKey: "PAID_OVH_APPLICATION_KEY",
	applicationSecret: "PAID_OVH_APPLICATION_SECRET",
	consumerKey: "PAID_OVH_CONSUMER_KEY",
	datacenters: "PAID_OVH_DATACENTERS",
	enabled: "PAID_OVH_ENABLED",
	endpoint: "PAID_OVH_ENDPOINT",
	image: "PAID_OVH_IMAGE",
	sshKey: "PAID_OVH_SSH_KEY",
	sshSources: "PAID_OVH_SSH_SOURCES",
	subsidiary: "PAID_OVH_SUBSIDIARY",
} as const;

/** The subsidiary of an account on each OVH API. */
const DEFAULT_SUBSIDIARY: Record<OvhEndpoint, string> = {
	ca: "CA",
	eu: "FR",
	us: "US",
};

export interface PaidOvhConfig {
	applicationKey: string;
	applicationSecret: string;
	consumerKey: string;
	/** Datacenters VPS may be ordered in; null: every one the account sells. */
	datacenters: readonly string[] | null;
	endpoint: OvhEndpoint;
	/** OS image of every VPS, by name (`Ubuntu 24.04`). */
	image: string;
	/** The private key (OpenSSH or PEM) the API installs the agent with. */
	sshKey: string;
	/** IPv4 CIDRs SSH is open to on a VPS (the API's egress); default everyone. */
	sshSources: readonly string[];
	/** The account's OVH subsidiary (`FR`, `US`, ...). */
	subsidiary: string;
}

const KEYS = [
	"applicationKey",
	"applicationSecret",
	"consumerKey",
	"sshKey",
] as const;
const OVH_PREFIX = /^ovh-/;
const SUBSIDIARY = /^[A-Z]{2,4}$/;
const IPV4_CIDR = /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/;

/** Null (off) unless every key is set; a partial set is a configuration error. */
export function parsePaidOvhConfig(
	env: Record<string, unknown>
): PaidOvhConfig | null {
	const enabled = text(env[PAID_OVH_ENV.enabled]);
	check(
		enabled === null || enabled === "0" || enabled === "1",
		PAID_OVH_ENV.enabled,
		'must be "1" (on) or "0" (off)'
	);
	const keys = KEYS.map((key) => text(env[PAID_OVH_ENV[key]]));
	if (enabled === "0" || keys.every((value) => !value)) {
		return null;
	}
	const missing = KEYS.filter((_, index) => !keys[index]);
	check(
		missing.length === 0,
		PAID_OVH_ENV[missing[0] ?? "sshKey"],
		`must be set with ${KEYS.map((key) => PAID_OVH_ENV[key]).join(", ")}`
	);
	const [applicationKey, applicationSecret, consumerKey, encodedKey] =
		keys as string[];
	const endpoint = (text(env[PAID_OVH_ENV.endpoint]) ?? "eu").replace(
		OVH_PREFIX,
		""
	) as OvhEndpoint;
	check(
		endpoint in OVH_API_URLS,
		PAID_OVH_ENV.endpoint,
		'must be "eu", "ca" or "us"'
	);
	const subsidiary = (
		text(env[PAID_OVH_ENV.subsidiary]) ?? DEFAULT_SUBSIDIARY[endpoint]
	).toUpperCase();
	check(
		SUBSIDIARY.test(subsidiary),
		PAID_OVH_ENV.subsidiary,
		"must be an OVH subsidiary such as FR, CA or US"
	);
	const listed = splitList(text(env[PAID_OVH_ENV.datacenters])).map((code) =>
		code.toUpperCase()
	);
	check(
		listed.every((code) => OVH_VPS_DATACENTER_CODES.includes(code)),
		PAID_OVH_ENV.datacenters,
		`must be OVH VPS datacenters among ${OVH_VPS_DATACENTER_CODES.join(", ")}`
	);
	const sshKey = Buffer.from(encodedKey ?? "", "base64").toString("utf8");
	check(
		sshKey.includes("PRIVATE KEY-----"),
		PAID_OVH_ENV.sshKey,
		"must be the base64 of an SSH private key file"
	);
	const sshSources = splitList(text(env[PAID_OVH_ENV.sshSources]));
	check(
		sshSources.every((source) => IPV4_CIDR.test(source)),
		PAID_OVH_ENV.sshSources,
		"must be IPv4 CIDRs (203.0.113.0/24)"
	);
	return {
		applicationKey: applicationKey ?? "",
		applicationSecret: applicationSecret ?? "",
		consumerKey: consumerKey ?? "",
		datacenters: listed.length > 0 ? [...new Set(listed)] : null,
		endpoint,
		image: text(env[PAID_OVH_ENV.image]) ?? DEFAULT_OVH_IMAGE,
		sshKey,
		sshSources: sshSources.length > 0 ? sshSources : ["0.0.0.0/0"],
		subsidiary,
	};
}
