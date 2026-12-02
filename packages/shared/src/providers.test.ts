import { describe, expect, test } from "bun:test";

import { dtoForClient, type GameServerDto } from "./api";
import { GAMES } from "./games";
import {
	OVH_FLAVOR_SPECS,
	OVH_LOCATION_IDS,
	OVH_REGIONS,
	ovhFlavorsFor,
	ovhLocationsFor,
} from "./ovh";
import {
	LOCATIONS,
	LocationIdSchema,
	PLAN_LIST,
	PLANS,
	planAvailableIn,
	planSellableIn,
	validatePlanChange,
} from "./plans";
import {
	HETZNER_ONLY,
	isLocationOpenWith,
	legacyLocationId,
	locationListFor,
	locationOffers,
	openLocations,
	providerOf,
} from "./providers";

const EU = { ovhEndpoint: "eu" } as const;
const US = { ovhEndpoint: "us" } as const;

describe("OVH flavor table", () => {
	test("every plan maps to flavors with at least its vCPU and RAM", () => {
		for (const plan of PLAN_LIST) {
			for (const flavor of ovhFlavorsFor(plan.id)) {
				const spec = OVH_FLAVOR_SPECS[flavor];
				expect(spec, `${plan.id} -> ${flavor}`).toBeDefined();
				expect(spec?.vcpus ?? 0).toBeGreaterThanOrEqual(plan.vcpu);
				expect((spec?.ramGb ?? 0) * 1024).toBeGreaterThanOrEqual(plan.memoryMb);
			}
		}
	});

	test("a plan change between plans still changes the flavor", () => {
		const check = validatePlanChange({
			current: PLANS.spark,
			game: GAMES["minecraft-java"],
			location: "ovh-gra",
			target: PLANS.ember,
		});
		expect(check).toMatchObject({ ok: true, serverTypeChanges: true });
	});
});

describe("OVH locations", () => {
	test("are OVH, coming soon by default and carry their ping host", () => {
		for (const id of OVH_LOCATION_IDS) {
			expect(LocationIdSchema.safeParse(id).success).toBe(true);
			expect(providerOf(id)).toBe("ovh");
			expect(LOCATIONS[id].comingSoon).toBe(true);
			expect(LOCATIONS[id].pingHost).toBe(OVH_REGIONS[id].pingHost);
			expect(LOCATIONS[id].networkZone).toBeUndefined();
		}
		expect(providerOf("fsn1")).toBe("hetzner");
	});

	test("offer every plan, but sell none while OVH is off", () => {
		expect(planAvailableIn(PLANS.spark, "ovh-gra")).toBe(true);
		expect(planSellableIn(PLANS.spark, "ovh-gra")).toBe(false);
		expect(isLocationOpenWith("ovh-gra", HETZNER_ONLY)).toBe(false);
		expect(openLocations(HETZNER_ONLY)).toEqual(["fsn1", "nbg1", "hel1"]);
	});

	test("open only the regions of the configured endpoint", () => {
		expect(isLocationOpenWith("ovh-gra", EU)).toBe(true);
		expect(isLocationOpenWith("ovh-vin", EU)).toBe(false);
		expect(isLocationOpenWith("ovh-vin", US)).toBe(true);
		expect(isLocationOpenWith("ovh-gra", US)).toBe(false);
		expect(openLocations(US)).toEqual([
			"fsn1",
			"nbg1",
			"hel1",
			...ovhLocationsFor("us"),
		]);
		// Hetzner coming-soon regions stay closed whatever OVH does.
		expect(isLocationOpenWith("ash", EU)).toBe(false);
	});

	test("the catalog list opens OVH regions only while configured", () => {
		const off = locationListFor(HETZNER_ONLY);
		expect(off.find((l) => l.id === "ovh-sbg")?.comingSoon).toBe(true);
		const on = locationListFor(EU);
		expect(on.find((l) => l.id === "ovh-sbg")?.comingSoon).toBe(false);
		expect(on.find((l) => l.id === "ovh-hil")?.comingSoon).toBe(true);
		expect(on.find((l) => l.id === "ash")?.comingSoon).toBe(true);
	});

	test("the Static IP add-on is not offered on OVH", () => {
		expect(locationOffers("staticIp", "fsn1")).toBe(true);
		expect(locationOffers("staticIp", "ovh-gra")).toBe(false);
	});
});

describe("old clients", () => {
	const dto = {
		location: "ovh-bhs",
		pendingPlanId: null,
		planId: "colossus",
	} as unknown as GameServerDto;

	test("get a Hetzner location id for an OVH server", () => {
		expect(legacyLocationId("ovh-bhs")).toBe("ash");
		expect(legacyLocationId("nbg1")).toBe("nbg1");
		const legacy = dtoForClient(dto, new Set());
		expect(legacy.location).toBe("ash");
		expect(legacy.planId).toBe("titan");
		const v5 = dtoForClient(dto, new Set(["plans-v5"]));
		expect(v5).toMatchObject({ location: "ash", planId: "colossus" });
	});

	test("with locations-ovh see the real location", () => {
		const current = dtoForClient(dto, new Set(["plans-v5", "locations-ovh"]));
		expect(current).toBe(dto);
	});
});
