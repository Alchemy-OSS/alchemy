/**
 * Hetzner server type facts the stacks need without an API call: memory
 * per type (to validate a `GS_SERVER_TYPE` override, v5 B3), the larger
 * type of a server with extra memory (a plan add-on), the types
 * a capacity fallback wake may use, and the waker type candidates per
 * location (v5 H5). Pure; import via `@alchemy/infra/server-types`.
 *
 * `scripts/hetzner-preflight.ts` compares {@link SERVER_TYPE_MEMORY_MB}
 * with the live `GET /v1/server_types` (`memory`, in GB) so drift shows up.
 */
import type { GameServerStackEnv } from "@alchemy/shared/api";
import type { HetznerServerTypesResponse } from "@alchemy/shared/availability";
import { planServerTypeIn } from "@alchemy/shared/hetzner-offers";
import type {
	HetznerLocationId,
	LocationId,
	NetworkZone,
	Plan,
} from "@alchemy/shared/plans";

const GB = 1024;

/** Memory (MB) of every Hetzner shared/dedicated x86 type we may run. */
export const SERVER_TYPE_MEMORY_MB: Readonly<Record<string, number>> = {
	// Dedicated vCPU (CCX).
	ccx13: 8 * GB,
	ccx23: 16 * GB,
	ccx33: 32 * GB,
	ccx43: 64 * GB,
	ccx53: 128 * GB,
	ccx63: 192 * GB,
	// Shared vCPU, regional (CPX, first generation: US and Singapore).
	cpx11: 2 * GB,
	// Shared vCPU, regional (CPX, second generation).
	cpx12: 2 * GB,
	cpx21: 4 * GB,
	cpx22: 4 * GB,
	cpx31: 8 * GB,
	cpx32: 8 * GB,
	cpx41: 16 * GB,
	cpx42: 16 * GB,
	cpx51: 32 * GB,
	cpx52: 24 * GB,
	cpx62: 32 * GB,
	// Shared vCPU, cost-optimized (CX, EU only). cx22..cx52 are the
	// pre-2025 names some existing servers still run.
	cx22: 4 * GB,
	cx23: 4 * GB,
	cx32: 8 * GB,
	cx33: 8 * GB,
	cx42: 16 * GB,
	cx43: 16 * GB,
	cx52: 32 * GB,
	cx53: 32 * GB,
};

/** Memory of a type in MB, or undefined for a type this table does not know. */
export const serverTypeMemoryMb = (type: string): number | undefined =>
	SERVER_TYPE_MEMORY_MB[type.toLowerCase()];

/**
 * Validate a `GS_SERVER_TYPE` override for a plan: a known type with at
 * least the plan's memory (the game's `-Xmx`/limits are sized from the
 * plan). Returns an error message, or null when the override is fine.
 */
export const serverTypeOverrideError = (
	type: string,
	plan: Plan
): string | null => {
	const memoryMb = serverTypeMemoryMb(type);
	if (memoryMb === undefined) {
		return `GS_SERVER_TYPE "${type}" is not a known Hetzner server type`;
	}
	if (memoryMb < plan.memoryMb) {
		return `GS_SERVER_TYPE "${type}" has ${memoryMb} MB of memory, less than plan "${plan.id}" (${plan.memoryMb} MB)`;
	}
	return null;
};

/**
 * v5 B3: the VM type of a game server stack. `GS_SERVER_TYPE` (a capacity
 * fallback wake) must be a known type with at least the plan's memory;
 * absent = the plan's type in the server's location (`planServerTypeIn`:
 * the US runs cpx21 ... cpx51). Throws a readable error.
 */
export const resolveServerType = (
	env: Pick<GameServerStackEnv, "GS_LOCATION" | "GS_SERVER_TYPE">,
	plan: Plan
): string => {
	const own = planServerTypeIn(plan, env.GS_LOCATION);
	const serverType = env.GS_SERVER_TYPE ?? own;
	if (serverType === own) {
		return serverType;
	}
	const error = serverTypeOverrideError(serverType, plan);
	if (error) {
		throw new Error(`Invalid game server stack environment:\n  - ${error}`);
	}
	return serverType;
};

const SERVER_TYPE_FAMILY_RE = /^([a-z]+)\d*(\d)$/;

/** Family and generation of a type: "cpx2" for cpx12 ... cpx62, "ccx3" for ccx13 ... ccx63. */
const serverTypeFamily = (type: string): string => {
	const match = SERVER_TYPE_FAMILY_RE.exec(type.toLowerCase());
	return match ? `${match[1]}${match[2]}` : type;
};

/**
 * The VM type of a server with extra memory (a plan add-on): the smallest
 * type of the same family and generation as the plan's own type in the
 * location with at least the plan's memory plus `extraGb`. Null without
 * extra memory, or when the family has no type that large (the plan's
 * own type then runs, and the game gets no extra memory).
 */
export const extraMemoryServerType = (
	plan: Plan,
	location: LocationId,
	extraGb: number
): string | null => {
	if (!(extraGb > 0)) {
		return null;
	}
	const family = serverTypeFamily(planServerTypeIn(plan, location));
	const needMb = plan.memoryMb + extraGb * GB;
	const fits = Object.entries(SERVER_TYPE_MEMORY_MB)
		.filter(
			([type, memoryMb]) =>
				serverTypeFamily(type) === family && memoryMb >= needMb
		)
		.sort((a, b) => a[1] - b[1]);
	return fits[0]?.[0] ?? null;
};

/**
 * Shared-vCPU types a capacity fallback may use, in preference order:
 * the current Regular Performance CPX generation (what the plans run on
 * since 2026-11-28), then cost-optimized CX (cheaper and slower, EU only,
 * rarely in stock), then the first CPX generation (the US only).
 */
const FALLBACK_PREFERENCE = [
	"cpx12",
	"cpx22",
	"cpx32",
	"cpx42",
	"cpx52",
	"cpx62",
	"cx23",
	"cx33",
	"cx43",
	"cx53",
	"cpx11",
	"cpx21",
	"cpx31",
	"cpx41",
	"cpx51",
] as const;

/**
 * v5 B3: shared-vCPU types with exactly the plan's memory, for a wake
 * whose own type in `location` (`planServerTypeIn`) is sold out there
 * (the provisioner passes one as `GS_SERVER_TYPE`). Never used for new
 * servers. Which of them exist in the location is a stock check.
 */
export const capacityFallbackServerTypes = (
	plan: Plan,
	location: LocationId
): string[] =>
	FALLBACK_PREFERENCE.filter(
		(type) =>
			type !== planServerTypeIn(plan, location) &&
			SERVER_TYPE_MEMORY_MB[type] === plan.memoryMb
	);

/**
 * v5 H5: waker VM type candidates per location, first = default. The
 * waker needs ~200 MB, so the smallest type that is in stock wins.
 */
export const WAKER_SERVER_TYPE_CANDIDATES: Readonly<
	Record<HetznerLocationId, readonly string[]>
> = {
	ash: ["cpx11", "cpx21"],
	fsn1: ["cx23", "cpx12", "cpx22"],
	hel1: ["cpx12", "cx23", "cpx22"],
	hil: ["cpx11", "cpx21"],
	nbg1: ["cx23", "cpx12", "cpx22"],
	sin: ["cpx12", "cpx11", "cpx22"],
};

/**
 * v5 H5: the waker location of each network zone (one waker serves the
 * whole zone; `PLATFORM_WAKER_LOCATIONS=eu-central` means nbg1).
 */
export const ZONE_WAKER_LOCATION: Readonly<
	Record<NetworkZone, HetznerLocationId>
> = {
	"ap-southeast": "sin",
	"eu-central": "nbg1",
	"us-east": "ash",
	"us-west": "hil",
};

const isPast = (value: string | undefined, now: Date): boolean => {
	if (!value) {
		return false;
	}
	const at = Date.parse(value);
	return Number.isFinite(at) && at <= now.getTime();
};

/** Whether `type` can be created in `location` according to the response. */
export const serverTypeInStock = (
	response: HetznerServerTypesResponse,
	type: string,
	location: string,
	now: Date
): boolean => {
	const entry = response.server_types.find(
		(candidate) => candidate.name === type
	);
	if (!entry || isPast(entry.deprecation?.unavailable_after, now)) {
		return false;
	}
	return entry.locations.some(
		(item) =>
			item.name === location &&
			item.available !== false &&
			!isPast(item.deprecation?.unavailable_after, now)
	);
};

/**
 * First candidate in stock in `location`, or the first candidate when
 * none is (the create then fails with Hetzner's own error, which names
 * the type). Without a response (no token), the first candidate.
 */
export const pickServerType = (
	candidates: readonly string[],
	location: string,
	response: HetznerServerTypesResponse | undefined,
	now: Date = new Date()
): string => {
	const [first] = candidates;
	if (first === undefined) {
		throw new Error(`No server type candidates for ${location}`);
	}
	if (!response) {
		return first;
	}
	return (
		candidates.find((type) =>
			serverTypeInStock(response, type, location, now)
		) ?? first
	);
};
