import { PLANS_V9_ON_SALE } from "./plans-v9-switch";

/**
 * Client capabilities (v5): gate values older clients would reject.
 *
 * On their own, without the schemas of `./api`, because every page of the
 * web app sends them: importing them from `./api` put the whole API contract
 * and the game catalog into the first download of every page (#56).
 */

/**
 * Request header (REST) listing what the client understands, comma
 * separated. Browsers cannot set WS headers, so the WS URL carries the
 * same list as `?caps=`.
 */
export const CLIENT_CAPABILITIES_HEADER = "X-Alchemy-Client-Capabilities";
export const CLIENT_CAPABILITIES_QUERY = "caps";

export const CLIENT_CAPABILITIES = [
	/** Parses every v5 plan id (`colossus`). */
	"plans-v5",
	/**
	 * More games: parses every game id of the more-games batch (`gmod`,
	 * `rust`, ...). See `gameVisibleToClient` (`./api`).
	 */
	"games-v8",
	/** Parses the `members` permission ("Manage members"). */
	"members-admin",
	/**
	 * Parses the Azure region location ids (`southeastasia`, ...), the
	 * locations of customer servers since `SERVER_CLOUD=azure`. See
	 * `dtoForClient` (`./api`) and `locationVisibleToClient` (`./client-dto`).
	 */
	"regions-azure",
	/** Parses the v9 plan ids (`small`, `medium-plus`, ...). */
	"plans-v9",
	/**
	 * Follows long work: a `202` with a task is read until the task ends
	 * (`./long-tasks`).
	 */
	"long-tasks",
] as const;
export type ClientCapability = (typeof CLIENT_CAPABILITIES)[number];

/**
 * What clients of this build send: every capability, `plans-v9` only once
 * the v9 plans are on sale (this build does not parse their ids before).
 */
export function clientCapabilitiesWith(
	v9OnSale: boolean
): readonly ClientCapability[] {
	return v9OnSale
		? CLIENT_CAPABILITIES
		: CLIENT_CAPABILITIES.filter((capability) => capability !== "plans-v9");
}

export const CURRENT_CLIENT_CAPABILITIES: readonly ClientCapability[] =
	clientCapabilitiesWith(PLANS_V9_ON_SALE);

/**
 * The capabilities that only decide what a client gets to see: which games,
 * plans, regions and permissions. `long-tasks` is not one of them: it
 * changes how an answer arrives, so a client must ask for it itself.
 */
export const CURRENT_VISIBLE_CAPABILITIES: readonly ClientCapability[] =
	CURRENT_CLIENT_CAPABILITIES.filter(
		(capability) => capability !== "long-tasks"
	);

/** `"plans-v5"` header / query value for {@link CURRENT_CLIENT_CAPABILITIES}. */
export function formatClientCapabilities(
	capabilities: readonly ClientCapability[] = CURRENT_CLIENT_CAPABILITIES
): string {
	return capabilities.join(",");
}
