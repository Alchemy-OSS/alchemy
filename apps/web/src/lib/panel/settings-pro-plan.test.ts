import { describe, expect, test } from "bun:test";

import { planCompareRows, planPlainLine, planSpecsLine } from "./settings-plan";

const SMALL = {
	diskGb: 40,
	hetznerServerType: "cpx22",
	memoryMb: 4096,
	priceHourlyCents: 2,
	priceMonthlyCents: 800,
	vcpu: 2,
	volumeGb: 15,
};
const LARGE = {
	diskGb: 80,
	hetznerServerType: "cpx32",
	memoryMb: 8192,
	priceHourlyCents: 4,
	priceMonthlyCents: 1600,
	vcpu: 4,
	volumeGb: 30,
};

describe("settings plan", () => {
	test("a plan reads as memory and storage", () => {
		expect(planPlainLine(SMALL)).toBe("4 GB memory · 15 GB storage");
		expect(planSpecsLine(SMALL)).toBe("2 shared vCPU · 40 GB system disk");
		expect(
			planSpecsLine({ ...SMALL, hetznerServerType: "Standard_D2als_v6" })
		).toBe("2 vCPU · 40 GB system disk");
	});

	test("a subscription compares memory, storage and the monthly price", () => {
		const rows = planCompareRows(SMALL, LARGE, "subscription");
		expect(rows.map((row) => row.label)).toEqual([
			"Memory",
			"Storage",
			"Price",
		]);
		expect(rows[0]).toEqual({
			direction: "up",
			from: "4 GB",
			label: "Memory",
			to: "8 GB",
		});
		expect(rows[2]?.from).toBe("$8.00/mo");
		expect(rows[2]?.to).toBe("$16.00/mo");
	});

	test("usage billing compares the hourly price, free has no price row", () => {
		expect(planCompareRows(SMALL, LARGE, "usage").at(-1)?.label).toBe(
			"Price while running"
		);
		expect(
			planCompareRows(SMALL, LARGE, "free").map((row) => row.label)
		).toEqual(["Memory", "Storage"]);
	});

	test("specs add CPU and the system disk", () => {
		const rows = planCompareRows(SMALL, LARGE, "subscription", { specs: true });
		expect(rows.map((row) => row.label)).toEqual([
			"Memory",
			"Storage",
			"CPU",
			"System disk",
			"Price",
		]);
	});

	test("moving down keeps the larger storage and says so", () => {
		const rows = planCompareRows(LARGE, SMALL, "subscription", {
			keepsLargerStorage: true,
		});
		expect(rows[0]?.direction).toBe("down");
		expect(rows[1]).toEqual({
			direction: "same",
			from: "30 GB",
			label: "Storage",
			to: "30 GB (kept)",
		});
	});
});
