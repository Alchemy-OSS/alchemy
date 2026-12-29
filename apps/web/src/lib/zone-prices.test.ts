import { afterEach, describe, expect, test } from "bun:test";
import {
	AZURE_LOCATION_IDS,
	LAUNCH_LOCATIONS,
	LOCATION_LIST,
	type LocationId,
	priceZoneOf,
} from "@alchemy/shared/locations";
import { installOpenLocations } from "@alchemy/shared/open-locations";
import { PLAN_LIST } from "@alchemy/shared/plans";
import { planPricesByZone } from "@alchemy/shared/zone-prices";

import { planZonePrices, serverPlan } from "@/lib/plans-view";

afterEach(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

const OPEN_LISTS: Record<string, readonly LocationId[]> = {
	azure: AZURE_LOCATION_IDS,
	"every location": LOCATION_LIST.map(({ id }) => id),
	launch: LAUNCH_LOCATIONS,
};

describe("catalogue zone prices (#106)", () => {
	for (const [name, open] of Object.entries(OPEN_LISTS)) {
		test(`are what the site and the panel show: ${name}`, () => {
			installOpenLocations(open);
			for (const plan of PLAN_LIST) {
				const listed = planPricesByZone(plan);
				const rows = planZonePrices(plan).filter((row) => row.open);
				expect(Object.keys(listed).sort()).toEqual(
					rows.map((row) => row.zone.id).sort()
				);
				for (const { id: location } of rows.flatMap((row) => row.locations)) {
					const shown = serverPlan({ location, planId: plan.id });
					expect(listed[priceZoneOf(location).id]).toEqual({
						priceHourlyCents: shown?.priceHourlyCents ?? -1,
						priceMonthlyCents: shown?.priceMonthlyCents ?? -1,
					});
				}
			}
		});
	}
});
