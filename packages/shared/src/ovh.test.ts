import { describe, expect, test } from "bun:test";

import { OVH_FLAVOR_SPECS, OVH_PLAN_FLAVORS, ovhFlavorsFor } from "./ovh";
import { PLAN_LIST } from "./plans";

describe("OVH plan flavors", () => {
	test("every plan has a primary and a fallback flavor with at least its vCPU and RAM", () => {
		for (const plan of PLAN_LIST) {
			const flavors = ovhFlavorsFor(plan.id);
			expect(flavors).toEqual([
				OVH_PLAN_FLAVORS[plan.id].primary,
				OVH_PLAN_FLAVORS[plan.id].fallback,
			]);
			for (const name of flavors) {
				const spec = OVH_FLAVOR_SPECS[name];
				expect(spec).toBeDefined();
				expect(spec?.vcpus ?? 0).toBeGreaterThanOrEqual(plan.vcpu);
				expect((spec?.ramGb ?? 0) * 1024).toBeGreaterThanOrEqual(plan.memoryMb);
			}
		}
	});

	test("the fallback differs from the primary", () => {
		for (const entry of Object.values(OVH_PLAN_FLAVORS)) {
			expect(entry.fallback).not.toBe(entry.primary);
		}
	});
});
