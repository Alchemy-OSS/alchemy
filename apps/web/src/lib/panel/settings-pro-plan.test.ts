import { describe, expect, test } from "bun:test";

import {
	billingPeriodText,
	planCompareRows,
	planPlainLine,
	planSpecsLine,
} from "./settings-plan";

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

describe("billing period", () => {
	const now = Date.parse("2026-12-30T12:00:00.000Z");
	const day = (value: string) => value.slice(0, 10);
	const billing = {
		currentPeriodEnd: "2027-01-15T00:00:00.000Z",
		mode: "subscription",
		subscriptionId: "sub_1",
	} as const;
	const running = (
		fields: Parameters<typeof billingPeriodText>[0]["billing"]
	) => ({ billing: fields, complimentary: null, status: "active" as const });

	test("a running subscription renews, a canceled one ends", () => {
		expect(billingPeriodText(running(billing), day, now)).toBe(
			" · renews 2027-01-15"
		);
		expect(
			billingPeriodText(
				running({ ...billing, cancelAtPeriodEnd: true }),
				day,
				now
			)
		).toBe(" · ends 2027-01-15");
	});

	test("a canceled subscription whose period is over has ended", () => {
		expect(
			billingPeriodText(
				running({
					...billing,
					cancelAtPeriodEnd: true,
					currentPeriodEnd: "2026-12-01T00:00:00.000Z",
				}),
				day,
				now
			)
		).toBe(" · ended 2026-12-01");
	});

	test("without a period there is nothing to say", () => {
		expect(
			billingPeriodText(
				running({ ...billing, currentPeriodEnd: null }),
				day,
				now
			)
		).toBe("");
	});

	test("a server suspended for its payment does not renew", () => {
		expect(
			billingPeriodText(
				{ ...running(billing), status: "suspended" },
				day,
				now
			)
		).toBe(" · not paid");
	});
});
