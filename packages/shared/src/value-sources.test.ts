import { describe, expect, test } from "bun:test";

import { AZURE_LOCATION_IDS } from "./locations";
import {
	OVH_VPS_DATACENTERS,
	OVH_VPS_VALUE_PLANS,
	ovhTrafficFits,
	ovhVpsStorageGb,
	parseOvhVpsStock,
} from "./ovh";
import { PLANS } from "./plans";
import {
	chooseValueSource,
	VALUE_SOURCE_ORDER,
	type ValueSourceInputs,
} from "./value-sources";

/** Issue #99: the Value sources of each location, and the OVH VPS catalogue. */

const OFF: ValueSourceInputs = {
	azureSpotInStock: true,
	estimatedMonthlyGb: null,
	ovhEnabled: false,
	ovhInStock: new Set(),
};
const ON = (
	inStock: string[],
	more: Partial<ValueSourceInputs> = {}
): ValueSourceInputs => ({
	...OFF,
	ovhEnabled: true,
	ovhInStock: new Set(inStock),
	...more,
});

describe("VALUE_SOURCE_ORDER (issue #99)", () => {
	test("the order of every location, in one table", () => {
		const names = Object.fromEntries(
			Object.entries(VALUE_SOURCE_ORDER).map(([location, steps]) => [
				location,
				steps.map((step) => {
					if (step.source === "ovh-vps") {
						return `ovh:${step.datacenters.join("|")}`;
					}
					if (step.source === "netcup") {
						return `netcup:${step.datacenter}`;
					}
					return step.source;
				}),
			])
		);
		expect(names).toEqual({
			australiaeast: ["ovh:SYD", "azure-spot"],
			centralindia: ["ovh:YNM", "azure-spot"],
			eastasia: ["ovh:SGP", "azure-spot"],
			eastus: ["ovh:US-EAST-VA|US-WEST-OR", "netcup:Manassas", "azure-spot"],
			indonesiacentral: ["ovh:SGP", "azure-spot"],
			japaneast: ["azure-spot"],
			malaysiawest: ["ovh:SGP", "azure-spot"],
			northcentralus: [
				"ovh:US-EAST-VA|US-WEST-OR",
				"netcup:Manassas",
				"azure-spot",
			],
			southeastasia: ["ovh:SGP", "azure-spot"],
			swedencentral: ["ovh:DE|GRA|SBG|UK", "netcup:Nuremberg", "azure-spot"],
			westeurope: ["ovh:DE|GRA|SBG|UK", "netcup:Nuremberg", "azure-spot"],
			westus2: ["ovh:US-WEST-OR|US-EAST-VA", "netcup:Manassas", "azure-spot"],
		});
		expect(Object.keys(VALUE_SOURCE_ORDER).sort()).toEqual(
			[...AZURE_LOCATION_IDS].sort()
		);
	});

	test("every OVH datacenter of the table is known, and only Asia-Pacific is capped", () => {
		for (const steps of Object.values(VALUE_SOURCE_ORDER)) {
			for (const step of steps) {
				if (step.source === "ovh-vps") {
					for (const name of step.datacenters) {
						expect(OVH_VPS_DATACENTERS[name]).toBeDefined();
					}
				}
			}
		}
		const capped = Object.entries(OVH_VPS_DATACENTERS)
			.filter(([, datacenter]) => datacenter.trafficCapped)
			.map(([name]) => name)
			.sort();
		expect(capped).toEqual(["SGP", "SYD", "YNM"]);
	});
});

describe("chooseValueSource (issue #99)", () => {
	test("OVH off (the default): Azure Spot everywhere, OVH passed over as off", () => {
		for (const location of AZURE_LOCATION_IDS) {
			const decision = chooseValueSource(location, "spark", OFF);
			expect(decision.choice).toEqual({ source: "azure-spot" });
			expect(
				decision.skipped.find((skip) => skip.source === "ovh-vps")?.reason ??
					"off"
			).toBe("off");
		}
	});

	test("EU and UK: OVH first where in stock; else netcup (no driver), then Azure", () => {
		expect(
			chooseValueSource("westeurope", "spark", ON(["GRA", "UK"])).choice
		).toEqual({ datacenter: "GRA", source: "ovh-vps" });
		expect(chooseValueSource("swedencentral", "ember", ON([]))).toEqual({
			choice: { source: "azure-spot" },
			skipped: [
				{ reason: "out-of-stock", source: "ovh-vps" },
				{ reason: "no-driver", source: "netcup" },
			],
		});
	});

	test("US: whichever of Virginia and Oregon is in stock, nearest first", () => {
		expect(
			chooseValueSource("eastus", "ember", ON(["US-WEST-OR"])).choice
		).toEqual({ datacenter: "US-WEST-OR", source: "ovh-vps" });
		expect(
			chooseValueSource("westus2", "ember", ON(["US-EAST-VA", "US-WEST-OR"]))
				.choice
		).toEqual({ datacenter: "US-WEST-OR", source: "ovh-vps" });
	});

	test("Asia-Pacific: OVH only when in stock and the traffic fits, otherwise Azure", () => {
		const fits = ON(["SGP"], { estimatedMonthlyGb: 300 });
		expect(chooseValueSource("southeastasia", "spark", fits).choice).toEqual({
			datacenter: "SGP",
			source: "ovh-vps",
		});
		// Unknown traffic does not fit.
		expect(chooseValueSource("southeastasia", "spark", ON(["SGP"]))).toEqual({
			choice: { source: "azure-spot" },
			skipped: [{ reason: "traffic", source: "ovh-vps" }],
		});
		// Over 70% of VPS-1's 500 GB.
		expect(
			chooseValueSource(
				"australiaeast",
				"spark",
				ON(["SYD"], { estimatedMonthlyGb: 351 })
			).choice
		).toEqual({ source: "azure-spot" });
		expect(
			chooseValueSource(
				"centralindia",
				"ember",
				ON(["YNM"], { estimatedMonthlyGb: 700 })
			).choice
		).toEqual({ datacenter: "YNM", source: "ovh-vps" });
	});

	test("Japan: Azure only, even with OVH on", () => {
		expect(chooseValueSource("japaneast", "spark", ON(["SGP"]))).toEqual({
			choice: { source: "azure-spot" },
			skipped: [],
		});
	});

	test("sold out: nothing in stock anywhere in the order", () => {
		expect(
			chooseValueSource("westeurope", "spark", {
				...ON([]),
				azureSpotInStock: false,
			}).choice
		).toBeNull();
	});

	test("a plan without an OVH model is passed over", () => {
		expect(
			chooseValueSource("westeurope", "blaze", ON(["GRA"])).skipped[0]
		).toEqual({ reason: "no-plan", source: "ovh-vps" });
	});
});

describe("OVH VPS catalogue (issue #99)", () => {
	test("each Value plan's VPS carries at least the plan's storage", () => {
		for (const [planId, vps] of Object.entries(OVH_VPS_VALUE_PLANS)) {
			const plan = PLANS[planId as keyof typeof PLANS];
			expect(vps && ovhVpsStorageGb(vps)).toBeGreaterThanOrEqual(plan.volumeGb);
		}
	});

	test("traffic fits at or below 70% of the cap; unknown never fits", () => {
		const vps1 = { trafficCapGb: 500 };
		const vps2 = { trafficCapGb: 1000 };
		expect(ovhTrafficFits(vps1, 350)).toBe(true);
		expect(ovhTrafficFits(vps1, 350.1)).toBe(false);
		expect(ovhTrafficFits(vps2, 700)).toBe(true);
		expect(ovhTrafficFits(vps2, 701)).toBe(false);
		expect(ovhTrafficFits(vps1, 0)).toBe(true);
		for (const unknown of [null, undefined, Number.NaN, -1]) {
			expect(ovhTrafficFits(vps1, unknown)).toBe(false);
		}
	});

	test("the stock answer: only linuxStatus available counts", () => {
		expect(
			parseOvhVpsStock({
				datacenters: [
					{ datacenter: "GRA", linuxStatus: "available" },
					{ datacenter: "RBX", linuxStatus: "out-of-stock" },
					{ datacenter: "SBG", linuxStatus: "comingSoon" },
					{ datacenter: 7, linuxStatus: "available" },
				],
			})
		).toEqual(new Set(["GRA"]));
		expect(parseOvhVpsStock(null)).toEqual(new Set());
		expect(parseOvhVpsStock({ message: "error" })).toEqual(new Set());
	});
});
