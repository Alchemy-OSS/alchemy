import {
	type AzureConfig,
	assertAzureConfig,
	parseAzureConfig,
} from "./config-azure";
import {
	checkEnv as check,
	SHA256_HEX,
	splitList,
	envText as text,
} from "./config-values";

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

/**
 * The internal node API needs at least one node provider to create nodes
 * on (today Azure, `AZURE_*`).
 */
export function assertNodeApiConfig(config: {
	azure: unknown;
	nodeApi: NodeApiConfig | null;
}): void {
	if (config.nodeApi && !config.azure) {
		throw new Error(
			"NODE_API_KEYS needs a node provider to create nodes on (AZURE_*)"
		);
	}
}

/**
 * Config of requested nodes: the clouds they can live on (today Azure,
 * config-azure.ts) and the internal node API that requests them.
 */
export interface NodeConfig {
	/** AZURE_* (config-azure.ts); null when Azure is not configured. */
	azure: AzureConfig | null;
	/** NODE_API_KEYS; null: the internal node API is off. */
	nodeApi: NodeApiConfig | null;
}

export function parseNodeConfig(env: Record<string, unknown>): NodeConfig {
	return {
		azure: parseAzureConfig(env),
		nodeApi: parseNodeApiConfig(env),
	};
}

/** Cross-checks of the node config against the provisioner's driver. */
export function assertNodeConfig(
	config: NodeConfig & { provisionerDriver: string }
): void {
	assertAzureConfig(config);
	assertNodeApiConfig(config);
}
