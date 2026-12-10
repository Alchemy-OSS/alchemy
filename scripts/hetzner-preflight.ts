/**
 * Hetzner availability preflight (v5 B3/H5, runbook stage 0 and the daily
 * CI job). Reads `GET /v1/server_types` (the datacenter endpoints return
 * 410 since 2026-10-01) and reports:
 *
 *   - every sellable plan × open location (Europe: fsn1, nbg1, hel1, plus
 *     the locations of the zones in `OPEN_PRICE_ZONES`, where the plan's
 *     type exists; the US runs the first CPX generation) with no stock: new
 *     checkouts there are sold out;
 *   - for each sold-out pair, the other shared types with the plan's memory
 *     that are in stock (only a wake of an EXISTING server may fall back to
 *     them; plans run on CPX, so in the EU that is the CX type);
 *   - for each network zone of those locations, the first in-stock waker
 *     candidate;
 *   - drift between the memory table in packages/infra/src/server-types.ts
 *     and Hetzner's.
 *
 *   HCLOUD_TOKEN=… [OPEN_PRICE_ZONES=us,sin] bun scripts/hetzner-preflight.ts [--json] [--strict]
 *
 * Exits 1 when a sellable plan is in stock in no open location, a waker
 * zone has no in-stock candidate, or the memory table drifted
 * (`--strict`: also on any sold-out plan × location); 2 on a usage or API
 * error. Read-only; a read-only token is enough.
 */
import type { FetchLike } from "../packages/infra/src/hetzner-api";
import { hetznerList } from "../packages/infra/src/hetzner-api";
import {
	capacityFallbackServerTypes,
	SERVER_TYPE_MEMORY_MB,
	serverTypeInStock,
	WAKER_SERVER_TYPE_CANDIDATES,
	ZONE_WAKER_LOCATION,
} from "../packages/infra/src/server-types";
import {
	type HetznerServerTypesResponse,
	HetznerServerTypesResponseSchema,
	planAvailabilityFromServerTypes,
} from "../packages/shared/src/availability";
import { planServerTypeIn } from "../packages/shared/src/hetzner-offers";
import { parseOpenZones } from "../packages/shared/src/open-locations";
import {
	ALL_LOCATIONS,
	BASE_PRICE_ZONE,
	EU_LOCATIONS,
	LAUNCH_WAKER_NETWORK_ZONES,
	type LocationId,
	type NetworkZone,
	networkZoneOf,
	type Plan,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
} from "../packages/shared/src/plans";

const MB_PER_GB = 1024;

export interface SoldOutPair {
	/** Other shared types with the plan's memory in stock there (existing servers' wakes only). */
	fallbackInStock: string[];
	location: LocationId;
	planId: string;
	serverType: string;
}

export interface WakerZoneReport {
	candidates: readonly string[];
	inStock: string | null;
	location: LocationId;
	zone: NetworkZone;
}

export interface MemoryDrift {
	hetznerMb: number;
	tableMb: number;
	type: string;
}

export interface PreflightReport {
	/** Plan id -> open locations in stock. */
	available: Record<string, LocationId[]>;
	checkedAt: string;
	memoryDrift: MemoryDrift[];
	/** Sellable plans in stock in no open location. */
	plansWithoutStock: string[];
	soldOut: SoldOutPair[];
	wakers: WakerZoneReport[];
}

/**
 * The locations to check: Europe plus the zones `OPEN_PRICE_ZONES` lists
 * (the API opens such a zone once billing can charge its prices).
 */
export const preflightLocations = (
	openPriceZones: string | undefined
): LocationId[] => {
	const zones = [BASE_PRICE_ZONE, ...parseOpenZones(openPriceZones)];
	return ALL_LOCATIONS.filter((location) =>
		zones.includes(priceZoneOf(location).id)
	);
};

/** The launch waker zones plus the network zone of every checked location. */
const wakerZonesOf = (locations: readonly LocationId[]): NetworkZone[] => [
	...new Set<NetworkZone>([
		...LAUNCH_WAKER_NETWORK_ZONES,
		...locations.map(networkZoneOf),
	]),
];

const memoryDrift = (response: HetznerServerTypesResponse): MemoryDrift[] => {
	const drift: MemoryDrift[] = [];
	for (const type of response.server_types) {
		const tableMb = SERVER_TYPE_MEMORY_MB[type.name];
		const { memory } = type as { memory?: unknown };
		if (tableMb === undefined || typeof memory !== "number") {
			continue;
		}
		const hetznerMb = Math.round(memory * MB_PER_GB);
		if (hetznerMb !== tableMb) {
			drift.push({ hetznerMb, tableMb, type: type.name });
		}
	}
	return drift;
};

/** Build the report from a server types response (pure). */
export function preflightReport(
	response: HetznerServerTypesResponse,
	now: Date,
	{
		locations = EU_LOCATIONS,
		plans = SELLABLE_PLAN_LIST,
	}: { locations?: readonly LocationId[]; plans?: readonly Plan[] } = {}
): PreflightReport {
	const availability = planAvailabilityFromServerTypes(response, now, plans);
	const available: Record<string, LocationId[]> = {};
	const soldOut: SoldOutPair[] = [];
	const plansWithoutStock: string[] = [];
	for (const plan of plans) {
		const sold = locations.filter((location) =>
			plan.locations.includes(location)
		);
		const inStock = (availability[plan.id] ?? []).filter((location) =>
			sold.includes(location)
		);
		available[plan.id] = inStock;
		if (inStock.length === 0) {
			plansWithoutStock.push(plan.id);
		}
		for (const location of sold) {
			if (inStock.includes(location)) {
				continue;
			}
			soldOut.push({
				fallbackInStock: capacityFallbackServerTypes(plan, location).filter(
					(type) => serverTypeInStock(response, type, location, now)
				),
				location,
				planId: plan.id,
				serverType: planServerTypeIn(plan, location),
			});
		}
	}
	const wakers = wakerZonesOf(locations).map((zone): WakerZoneReport => {
		const location = ZONE_WAKER_LOCATION[zone];
		const candidates = WAKER_SERVER_TYPE_CANDIDATES[location];
		return {
			candidates,
			inStock:
				candidates.find((type) =>
					serverTypeInStock(response, type, location, now)
				) ?? null,
			location,
			zone,
		};
	});
	return {
		available,
		checkedAt: now.toISOString(),
		memoryDrift: memoryDrift(response),
		plansWithoutStock,
		soldOut,
		wakers,
	};
}

/** Exit code for a report: 1 on a blocking finding (see the module comment). */
export const preflightExitCode = (
	report: PreflightReport,
	strict: boolean
): number => {
	const blocking =
		report.plansWithoutStock.length > 0 ||
		report.wakers.some((waker) => waker.inStock === null) ||
		report.memoryDrift.length > 0 ||
		(strict && report.soldOut.length > 0);
	return blocking ? 1 : 0;
};

/** Human-readable report. */
export function formatPreflight(report: PreflightReport): string {
	const lines = [`Hetzner preflight (${report.checkedAt})`, "", "In stock:"];
	for (const [planId, locations] of Object.entries(report.available)) {
		lines.push(
			`  ${planId.padEnd(9)} ${locations.length > 0 ? locations.join(", ") : "NONE"}`
		);
	}
	lines.push("", "Sold out (new servers refused there; waitlist):");
	if (report.soldOut.length === 0) {
		lines.push("  none");
	}
	for (const pair of report.soldOut) {
		const fallback =
			pair.fallbackInStock.length > 0
				? `wake fallback in stock: ${pair.fallbackInStock.join(", ")}`
				: "NO wake fallback in stock";
		lines.push(
			`  ${pair.planId.padEnd(9)} ${pair.location.padEnd(5)} ${pair.serverType.padEnd(6)} ${fallback}`
		);
	}
	lines.push("", "Wakers (one per open network zone):");
	for (const waker of report.wakers) {
		lines.push(
			`  ${waker.zone.padEnd(12)} ${waker.location.padEnd(5)} ${waker.inStock ?? `NONE of ${waker.candidates.join(", ")} in stock`}`
		);
	}
	if (report.memoryDrift.length > 0) {
		lines.push("", "Memory table drift (packages/infra/src/server-types.ts):");
		for (const drift of report.memoryDrift) {
			lines.push(
				`  ${drift.type}: table ${drift.tableMb} MB, Hetzner ${drift.hetznerMb} MB`
			);
		}
	}
	if (report.plansWithoutStock.length > 0) {
		lines.push(
			"",
			`FAIL: no stock in any open location for: ${report.plansWithoutStock.join(", ")}`
		);
	}
	return lines.join("\n");
}

/** `GET /v1/server_types` (every page), validated. */
export async function fetchServerTypes(options: {
	fetch?: FetchLike;
	token: string;
}): Promise<HetznerServerTypesResponse> {
	const serverTypes = await hetznerList<unknown>(
		"/server_types",
		"server_types",
		options
	);
	return HetznerServerTypesResponseSchema.parse({ server_types: serverTypes });
}

export async function runPreflight(options: {
	argv: string[];
	env: Record<string, string | undefined>;
	fetch?: FetchLike;
	now?: Date;
}): Promise<{ exitCode: number; output: string; report: PreflightReport }> {
	let json = false;
	let strict = false;
	for (const arg of options.argv) {
		if (arg === "--json") {
			json = true;
		} else if (arg === "--strict") {
			strict = true;
		} else {
			throw new Error(
				`Unknown argument "${arg}"\nUsage: bun scripts/hetzner-preflight.ts [--json] [--strict]`
			);
		}
	}
	const token = options.env.HCLOUD_TOKEN?.trim();
	if (!token) {
		throw new Error("HCLOUD_TOKEN is required (a read-only token is enough)");
	}
	const response = await fetchServerTypes({ fetch: options.fetch, token });
	const report = preflightReport(response, options.now ?? new Date(), {
		locations: preflightLocations(options.env.OPEN_PRICE_ZONES),
	});
	const exitCode = preflightExitCode(report, strict);
	return {
		exitCode,
		output: json
			? JSON.stringify({ ...report, ok: exitCode === 0 }, null, 2)
			: formatPreflight(report),
		report,
	};
}

if (import.meta.main) {
	try {
		const result = await runPreflight({
			argv: process.argv.slice(2),
			env: process.env,
		});
		console.log(result.output);
		process.exit(result.exitCode);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
