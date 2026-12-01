/** The variable that holds the API key. The same name the SDK reads. */
export const API_KEY_ENV = "ALCHEMY_API_KEY";
/** The variable that holds the address of the API. The same name the SDK reads. */
export const API_URL_ENV = "ALCHEMY_API_URL";
/** Set to `1` to let the assistant change things. */
export const ACTIONS_ENV = "ALCHEMY_MCP_ACTIONS";
/** Set to `1`, next to {@link ACTIONS_ENV}, to offer the tools that spend money. */
export const PURCHASES_ENV = "ALCHEMY_MCP_PURCHASES";
/** Every Alchemy API key starts with this. */
export const API_KEY_PREFIX = "agc_";

/** A start-up problem the customer can fix. Its message never holds the key. */
export class ConfigError extends Error {
	override name = "ConfigError";
}

export interface McpConfig {
	/** True only when `ALCHEMY_MCP_ACTIONS` is exactly `1`. */
	readonly actionsEnabled: boolean;
	/** Kept in memory only. Not listed when the object is printed. */
	readonly apiKey: string;
	/** The address of the API. There is no built-in one. */
	readonly apiUrl: string;
	/**
	 * True only when `ALCHEMY_MCP_PURCHASES` is exactly `1`. The tools that
	 * spend money also need actions on, and the API key's own permission.
	 */
	readonly purchasesEnabled: boolean;
}

/**
 * Read the settings from the environment, and from nowhere else: the key is
 * never a tool argument, a command line argument or a file.
 */
export function readConfig(
	env: Readonly<Record<string, string | undefined>>
): McpConfig {
	const apiKey = (env[API_KEY_ENV] ?? "").trim();
	if (apiKey === "") {
		throw new ConfigError(
			`${API_KEY_ENV} is not set. Create an API key in the Alchemy panel under Account, API keys, then add it to the "env" part of this MCP server's settings as ${API_KEY_ENV}.`
		);
	}
	if (!apiKey.startsWith(API_KEY_PREFIX)) {
		throw new ConfigError(
			`${API_KEY_ENV} does not look like an Alchemy API key. A key starts with "${API_KEY_PREFIX}". Copy it again from the panel under Account, API keys.`
		);
	}
	const apiUrl = (env[API_URL_ENV] ?? "").trim();
	if (apiUrl === "") {
		throw new ConfigError(
			`${API_URL_ENV} is not set. Add the address of your Alchemy API to the "env" part of this MCP server's settings as ${API_URL_ENV}, next to ${API_KEY_ENV}.`
		);
	}
	return new Settings(apiKey, apiUrl, {
		actionsEnabled: (env[ACTIONS_ENV] ?? "").trim() === "1",
		purchasesEnabled: (env[PURCHASES_ENV] ?? "").trim() === "1",
	});
}

/** Holds the key in a private field: printing the settings never shows it. */
class Settings implements McpConfig {
	readonly actionsEnabled: boolean;
	readonly apiUrl: string;
	readonly purchasesEnabled: boolean;
	readonly #apiKey: string;

	constructor(
		apiKey: string,
		apiUrl: string,
		flags: { actionsEnabled: boolean; purchasesEnabled: boolean }
	) {
		this.#apiKey = apiKey;
		this.apiUrl = apiUrl;
		this.actionsEnabled = flags.actionsEnabled;
		this.purchasesEnabled = flags.purchasesEnabled;
	}

	get apiKey(): string {
		return this.#apiKey;
	}
}
