import { COST_ASSUMPTIONS_BY_ZONE, EUR_TO_USD_BUFFERED } from "../economics";
import { PRICE_ZONES, type PriceZoneId } from "../plans";
import { type PriceSet, pricingFromPriceSet } from "./lines";

/**
 * Test fixtures: a Hetzner `GET /v1/pricing` body rebuilt from the
 * committed cost snapshots (`COST_ASSUMPTIONS_BY_ZONE`, EUR at the
 * buffered rate), so the costs it yields equal the snapshot. Used by the
 * shared and API server price watch tests.
 */

const SNAPSHOT_ZONES: readonly PriceZoneId[] = ["eu", "sin"];

const eur = (usdCents: number) => usdCents / 100 / EUR_TO_USD_BUFFERED;

/** The snapshot as a price set (EUR net amounts per line). */
export function snapshotPriceSet(): PriceSet {
	const lines: Record<string, number> = {};
	for (const zoneId of SNAPSHOT_ZONES) {
		const costs = COST_ASSUMPTIONS_BY_ZONE[zoneId];
		if (!costs) {
			continue;
		}
		for (const location of PRICE_ZONES[zoneId].locations) {
			for (const [type, cost] of Object.entries(costs.serverTypes)) {
				lines[`server_type:${type}:${location}:hourly`] = eur(cost.hourlyCents);
				lines[`server_type:${type}:${location}:monthly`] = eur(
					cost.monthlyCents
				);
			}
			lines[`floating_ip:ipv4:${location}:monthly`] = eur(
				costs.floatingIpv4MonthlyCents
			);
			lines[`primary_ip:ipv4:${location}:monthly`] = eur(
				costs.primaryIpv4MonthlyCents
			);
		}
		lines["volume:gb_month"] = eur(costs.volumeGbMonthlyCents);
	}
	return { currency: "EUR", lines };
}

/**
 * A pricing body from the snapshot with lines scaled (`factor` per line,
 * 1 = unchanged), removed (`drop`) or in another currency.
 */
export function pricingBody(
	options: {
		currency?: string;
		drop?: readonly string[];
		factor?: (line: string) => number;
	} = {}
): unknown {
	const set = snapshotPriceSet();
	const lines = Object.fromEntries(
		Object.entries(set.lines)
			.filter(([line]) => !options.drop?.includes(line))
			.map(([line, amount]) => [line, amount * (options.factor?.(line) ?? 1)])
	);
	return pricingFromPriceSet({
		currency: options.currency ?? set.currency,
		lines,
	});
}

/** A factor that scales the lines of one server type in some locations. */
export function scaleType(
	type: string,
	locations: readonly string[],
	factor: number
): (line: string) => number {
	return (line) =>
		locations.some((location) =>
			line.startsWith(`server_type:${type}:${location}:`)
		)
			? factor
			: 1;
}
