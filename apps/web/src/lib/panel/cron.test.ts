import { describe, expect, test } from "bun:test";

import { describeCron } from "./cron";

/** Steps that do not divide the hour or the day (issue #282). */
describe("describeCron: uneven steps", () => {
	test("minutes are listed, as the distance changes at the full hour", () => {
		expect(describeCron("*/45 * * * *")).toBe("Every hour at :00, :45");
		expect(describeCron("*/25 * * * *")).toBe("Every hour at :00, :25, :50");
	});

	test("hours are listed, as the distance changes at midnight", () => {
		expect(describeCron("0 */5 * * *")).toBe(
			"Every day at 00:00, 05:00, 10:00, 15:00, 20:00"
		);
		expect(describeCron("30 */10 * * 1")).toBe(
			"Every Monday at 00:30, 10:30, 20:30"
		);
	});

	test("even steps keep their distance", () => {
		expect(describeCron("*/15 * * * *")).toBe("Every 15 minutes");
		expect(describeCron("0 */8 * * *")).toBe("Every 8 hours");
		expect(describeCron("5 */1 * * *")).toBe("Every hour at :05");
	});

	test("a step of zero has no description", () => {
		expect(describeCron("*/0 * * * *")).toBeNull();
		expect(describeCron("0 */0 * * *")).toBeNull();
	});
});
