import type { PriceZoneId } from "./plans";

/**
 * Offline Hetzner cost data for the unit economics check (`./economics`).
 * The live check reads the same shape from `GET /v1/pricing`
 * (`costAssumptionsFromPricing`).
 */

export interface ServerTypeCost {
	hourlyCents: number;
	monthlyCents: number;
}

export interface CostAssumptions {
	/** ISO date the prices were read. */
	asOf: string;
	/** Floating IPv4, per month (the Static IP add-on's cost). */
	floatingIpv4MonthlyCents: number;
	/** Primary IPv4 of a VM, per month (billed hourly while the VM exists). */
	primaryIpv4MonthlyCents: number;
	/** Per Hetzner server type name (`cx23`, …). */
	serverTypes: Record<string, ServerTypeCost>;
	source: "snapshot" | "live";
	/** Volume storage per GB-month. */
	volumeGbMonthlyCents: number;
}

/**
 * Snapshots of Hetzner's `GET /v1/pricing` on 2026-11-28 (net EUR prices
 * × `EUR_TO_USD_BUFFERED` 1.19; the ECB rate that day was 1.0957), per
 * price zone, the most expensive location of the zone. They include
 * Hetzner's 2026 price rises. IPv4 and Volume prices are the same in every
 * location. The US sells only the first CPX generation, which the plans
 * run on there (`serverTypeIn`). Re-check with the script before creating
 * Polar prices.
 *
 * | type  | Helsinki | Nuremberg, Falkenstein | Singapore | (EUR / month)
 * | cpx22 | 16.49    | 19.49                  | 26.49     |
 * | cpx32 | 29.99    | 35.49                  | 48.99     |
 * | cpx42 | 58.99    | 69.49                  | 93.49     |
 * | cpx62 | 110.49   | 129.99                 | 171.99    |
 *
 * | type  | Ashburn, Hillsboro (EUR / month, EUR / hour)
 * | cpx21 | 31.99 / 0.0513
 * | cpx31 | 62.49 / 0.1001
 * | cpx41 | 120.49 / 0.1931
 * | cpx51 | 237.99 / 0.3814
 *
 * The US hourly prices of the retired dedicated plans (ccx23, ccx33) were
 * not read, so the US snapshot has no cost for them; the margin report
 * lists them without a margin (they are never sold).
 */
export const COST_ASSUMPTIONS_BY_ZONE: Partial<
	Record<PriceZoneId, CostAssumptions>
> = {
	eu: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 16.3982, monthlyCents: 10_232.81 },
			ccx33: { hourlyCents: 26.4061, monthlyCents: 16_480.31 },
			cpx22: { hourlyCents: 3.7128, monthlyCents: 2319.31 },
			cpx32: { hourlyCents: 6.7711, monthlyCents: 4223.31 },
			cpx42: { hourlyCents: 13.2566, monthlyCents: 8269.31 },
			cpx62: { hourlyCents: 24.7877, monthlyCents: 15_468.81 },
		},
		source: "snapshot",
		volumeGbMonthlyCents: 6.8068,
	},
	sin: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 20.6941, monthlyCents: 12_910.31 },
			ccx33: { hourlyCents: 33.2724, monthlyCents: 20_764.31 },
			cpx22: { hourlyCents: 5.0575, monthlyCents: 3152.31 },
			cpx32: { hourlyCents: 9.3415, monthlyCents: 5829.81 },
			cpx42: { hourlyCents: 17.8262, monthlyCents: 11_125.31 },
			cpx62: { hourlyCents: 32.7964, monthlyCents: 20_466.81 },
		},
		source: "snapshot",
		volumeGbMonthlyCents: 6.8068,
	},
	us: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			cpx21: { hourlyCents: 6.1047, monthlyCents: 3806.81 },
			cpx31: { hourlyCents: 11.9119, monthlyCents: 7436.31 },
			cpx41: { hourlyCents: 22.9789, monthlyCents: 14_338.31 },
			cpx51: { hourlyCents: 45.3866, monthlyCents: 28_320.81 },
		},
		source: "snapshot",
		volumeGbMonthlyCents: 6.8068,
	},
};
