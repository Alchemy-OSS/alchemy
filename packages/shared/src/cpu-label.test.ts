import { describe, expect, test } from "bun:test";

import { AZURE_PLAN_SIZES, AZURE_SIZE_SPECS } from "./azure-sizes";
import { cpuLabel, isSharedCpuSize, machineCpu } from "./cpu-label";
import { planInLocation } from "./location-prices";
import { HETZNER_CX_MEMORY_MB } from "./paid-hosts";
import { PLAN_LIST, PLANS } from "./plans";
import { VALUE_OFFER_LIST } from "./value-tier";

const AZURE_B_SERIES = "Standard_B";

describe("CPU label (issue #113)", () => {
	test("of the Azure sizes, only the burstable B series is shared", () => {
		for (const size of Object.keys(AZURE_SIZE_SPECS)) {
			expect([size, isSharedCpuSize(size)]).toEqual([
				size,
				size.startsWith(AZURE_B_SERIES),
			]);
		}
		for (const size of Object.values(AZURE_PLAN_SIZES)) {
			expect(isSharedCpuSize(size)).toBe(false);
		}
	});

	test("Hetzner's CX and CPX types are shared, CCX is not", () => {
		for (const type of [...Object.keys(HETZNER_CX_MEMORY_MB), "cpx22"]) {
			expect(isSharedCpuSize(type)).toBe(true);
		}
		expect(isSharedCpuSize("ccx23")).toBe(false);
		for (const plan of PLAN_LIST) {
			expect(isSharedCpuSize(plan.hetznerServerType)).toBe(!plan.dedicatedCpu);
		}
	});

	test("a machine type nobody listed counts as shared", () => {
		expect(isSharedCpuSize("vps-2027-model1")).toBe(true);
	});

	test("a plan is labelled by the machine it gets in its location", () => {
		expect(cpuLabel(planInLocation(PLANS.spark, "southeastasia"))).toBe(
			"2 vCPU"
		);
		expect(cpuLabel(planInLocation(PLANS.spark, "hel1"))).toBe("2 shared vCPU");
		expect(cpuLabel(PLANS.inferno)).toBe(`${PLANS.inferno.vcpu} vCPU`);
	});

	test("the server's own machine wins over its plan's", () => {
		const plan = planInLocation(PLANS.ember, "southeastasia");
		expect(cpuLabel(plan)).toBe("4 vCPU");
		expect(cpuLabel(plan, machineCpu("Standard_B2as_v2"))).toBe(
			"2 shared vCPU"
		);
		// Only the kind of machine is known: the plan's vCPU count stays.
		expect(cpuLabel(plan, machineCpu("cx33"))).toBe("4 shared vCPU");
		expect(cpuLabel(plan, null)).toBe("4 vCPU");
	});

	test("a Value server is shared only once it left its Spot size", () => {
		for (const offer of VALUE_OFFER_LIST) {
			for (const size of offer.spotSizes) {
				expect(machineCpu(size)).toEqual({ shared: false, vcpu: offer.vcpu });
			}
			expect(machineCpu(offer.regularSize)).toEqual({
				shared: true,
				vcpu: offer.vcpu,
			});
		}
	});

	test("a stored vCPU count wins over the size table", () => {
		expect(machineCpu("cpx31", 4)).toEqual({ shared: true, vcpu: 4 });
		expect(machineCpu("cpx31")).toEqual({ shared: true });
	});
});
