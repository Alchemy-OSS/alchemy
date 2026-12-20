import { AZURE_SIZE_SPECS } from "@alchemy/shared/admin-servers";
import { LocationIdSchema } from "@alchemy/shared/locations";

import { checkEnv as check, splitList, envText as text } from "./config-values";

/**
 * Complimentary servers (`POST /api/admin/servers`): operators create game
 * servers on Azure (the `AZURE_*` subscription) or Hetzner (the game
 * servers' project) outside checkout and billing. Every name the API reads
 * for them is listed here; the self-hosting docs (configuration,
 * "Complimentary servers") describe them.
 */

export const ADMIN_SERVERS_ENV = {
	agentApiUrl: "ADMIN_SERVERS_AGENT_API_URL",
	azureSizes: "ADMIN_AZURE_SIZES",
	hetznerEnabled: "ADMIN_SERVERS_HETZNER_ENABLED",
	hetznerImage: "ADMIN_HETZNER_IMAGE",
	hetznerLocations: "ADMIN_HETZNER_LOCATIONS",
	hetznerServerTypes: "ADMIN_HETZNER_SERVER_TYPES",
	hetznerToken: "ADMIN_HETZNER_TOKEN",
	max: "ADMIN_SERVERS_MAX",
} as const;

/** Default of `ADMIN_SERVERS_MAX`: live complimentary servers at once. */
export const DEFAULT_ADMIN_SERVERS_MAX = 5;

/** Default of `ADMIN_HETZNER_LOCATIONS`: every Hetzner Cloud location. */
export const DEFAULT_ADMIN_HETZNER_LOCATIONS = [
	"fsn1",
	"nbg1",
	"hel1",
	"ash",
	"hil",
	"sin",
] as const;
/**
 * Default of `ADMIN_HETZNER_SERVER_TYPES`: the shared-vCPU x64 types of
 * 4 GB and more (the plans' types, and the first CPX generation the US
 * and Singapore sell).
 */
export const DEFAULT_ADMIN_HETZNER_SERVER_TYPES = [
	"cpx22",
	"cpx32",
	"cpx42",
	"cpx62",
	"cpx21",
	"cpx31",
	"cpx41",
	"cpx51",
] as const;
export const DEFAULT_ADMIN_HETZNER_IMAGE = "ubuntu-24.04";
/**
 * Default of `ADMIN_AZURE_SIZES`: AMD B-series v2 sizes of 4 to 16 GB, and
 * the non-burstable AMD D v6 sizes Performance plans run on (issue #101)
 * for a server that must keep its full CPU (pay-as-you-go Linux, covered
 * by subscription credit; no Marketplace image or other paid add-on).
 */
export const DEFAULT_ADMIN_AZURE_SIZES = [
	"Standard_B2als_v2",
	"Standard_B2as_v2",
	"Standard_B4als_v2",
	"Standard_B4as_v2",
	"Standard_D2als_v6",
	"Standard_D4als_v6",
	"Standard_D4as_v6",
] as const;

export interface AdminHetznerConfig {
	/** Image of every server (`ubuntu-24.04`). */
	image: string;
	/** Locations an operator may pick (those Hetzner sells a listed type in). */
	locations: readonly string[];
	/** Server types an operator may pick (those Hetzner still sells). */
	serverTypes: readonly string[];
	/** Project token: `ADMIN_HETZNER_TOKEN`, else `HCLOUD_TOKEN`. */
	token: string;
}

export interface AdminServersConfig {
	/**
	 * HTTPS origin the agents of complimentary servers dial and download
	 * their bundle from: `ADMIN_SERVERS_AGENT_API_URL`, else `PUBLIC_API_URL`
	 * when that is https. Null: no complimentary servers (a VM could not
	 * reach this API).
	 */
	agentApiUrl: string | null;
	/** Azure sizes an operator may pick (in every `AZURE_REGIONS` region). */
	azureSizes: readonly string[];
	/**
	 * Hetzner side; null unless `ADMIN_SERVERS_HETZNER_ENABLED` is exactly
	 * "1" and a token is set (a platform `HCLOUD_TOKEN` alone never turns
	 * it on).
	 */
	hetzner: AdminHetznerConfig | null;
	/** Live (not deleted) complimentary servers allowed at once. */
	max: number;
}

/** A Hetzner server type name (`cpx22`, `cx33`, `cax11`, `ccx13`). */
const SERVER_TYPE = /^[a-z]{2,4}\d{1,3}$/;
/** A Hetzner image name (`ubuntu-24.04`). */
const IMAGE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const TRAILING_SLASHES = /\/+$/;
const WHOLE_NUMBER = /^\d{1,4}$/;

const httpsOrigin = (value: string | null): string | null =>
	value?.startsWith("https://") ? value.replace(TRAILING_SLASHES, "") : null;

const listOf = (
	env: Record<string, unknown>,
	name: string,
	fallback: readonly string[],
	lower = true
): string[] => {
	const values = splitList(text(env[name])).map((value) =>
		lower ? value.toLowerCase() : value
	);
	return values.length > 0 ? [...new Set(values)] : [...fallback];
};

export function parseAdminServersConfig(
	env: Record<string, unknown>
): AdminServersConfig {
	const explicitUrl = text(env[ADMIN_SERVERS_ENV.agentApiUrl]);
	check(
		explicitUrl === null || httpsOrigin(explicitUrl) !== null,
		ADMIN_SERVERS_ENV.agentApiUrl,
		"must be an https:// URL the VMs can reach"
	);
	const agentApiUrl =
		httpsOrigin(explicitUrl) ?? httpsOrigin(text(env.PUBLIC_API_URL));
	const azureSizes = listOf(
		env,
		ADMIN_SERVERS_ENV.azureSizes,
		DEFAULT_ADMIN_AZURE_SIZES,
		false
	);
	const unknownSize = azureSizes.find((size) => !AZURE_SIZE_SPECS[size]);
	check(
		unknownSize === undefined,
		ADMIN_SERVERS_ENV.azureSizes,
		`has ${unknownSize}; allowed: ${Object.keys(AZURE_SIZE_SPECS).join(", ")}`
	);
	const maxText = text(env[ADMIN_SERVERS_ENV.max]);
	check(
		maxText === null || WHOLE_NUMBER.test(maxText),
		ADMIN_SERVERS_ENV.max,
		"must be a whole number from 0 to 9999"
	);
	const max = maxText === null ? DEFAULT_ADMIN_SERVERS_MAX : Number(maxText);
	const enabledText = text(env[ADMIN_SERVERS_ENV.hetznerEnabled]);
	check(
		enabledText === null || enabledText === "0" || enabledText === "1",
		ADMIN_SERVERS_ENV.hetznerEnabled,
		'must be "1" (on) or "0" (off)'
	);
	const token =
		text(env[ADMIN_SERVERS_ENV.hetznerToken]) ?? text(env.HCLOUD_TOKEN);
	if (enabledText !== "1" || !token) {
		return { agentApiUrl, azureSizes, hetzner: null, max };
	}
	const list = (name: string, fallback: readonly string[]) =>
		listOf(env, name, fallback);
	const locations = list(
		ADMIN_SERVERS_ENV.hetznerLocations,
		DEFAULT_ADMIN_HETZNER_LOCATIONS
	);
	const serverTypes = list(
		ADMIN_SERVERS_ENV.hetznerServerTypes,
		DEFAULT_ADMIN_HETZNER_SERVER_TYPES
	);
	const image =
		text(env[ADMIN_SERVERS_ENV.hetznerImage]) ?? DEFAULT_ADMIN_HETZNER_IMAGE;
	check(
		locations.every((location) => LocationIdSchema.safeParse(location).success),
		ADMIN_SERVERS_ENV.hetznerLocations,
		`must be Hetzner locations among ${LocationIdSchema.options.join(", ")}`
	);
	check(
		serverTypes.every((type) => SERVER_TYPE.test(type)),
		ADMIN_SERVERS_ENV.hetznerServerTypes,
		'must be Hetzner server type names such as "cpx22"'
	);
	check(
		IMAGE.test(image),
		ADMIN_SERVERS_ENV.hetznerImage,
		'must be a Hetzner image name such as "ubuntu-24.04"'
	);
	return {
		agentApiUrl,
		azureSizes,
		hetzner: { image, locations, serverTypes, token },
		max,
	};
}
