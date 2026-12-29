import { describe, expect, test } from "bun:test";

import { inMs, inSeconds, median, speedTable } from "./speed-report";

describe("speed report", () => {
	test("the median is a load that happened", () => {
		expect(median([300, 100, 200])).toBe(200);
		expect(median([4, 1, 3, 2])).toBe(3);
	});

	test("a median over the target is bold; a missing one says so", () => {
		const table = speedTable(
			[
				{ format: inSeconds, limit: 2500, name: "Dashboard" },
				{ format: inMs, name: "Key" },
			],
			["Phone", "Desktop"],
			{ Dashboard: { Desktop: [900, 800, 2600], Phone: [3000, 2000, 4000] } }
		);
		expect(table.split("\n")).toEqual([
			"| Measured | Target | Phone, median | Phone, slowest | Desktop, median | Desktop, slowest |",
			"| --- | --- | --- | --- | --- | --- |",
			"| Dashboard | 2.50 s | **3.00 s** | 4.00 s | 0.90 s | 2.60 s |",
			"| Key |  | n/a | n/a | n/a | n/a |",
		]);
	});
});
