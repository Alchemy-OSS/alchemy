import { describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";
import type {
	PlanAddonQuoteLine,
	PlanAddonsDto,
	PlanAddonsQuote,
} from "@alchemy/shared/plan-addons";
import { PLANS } from "@alchemy/shared/plans";

import {
	confirmLabel,
	dueNowText,
	extraServerGames,
	freeSlots,
	monthlyAfterText,
	quoteLineText,
	rowMax,
	rowTarget,
	serversToDelete,
	showPlanAddons,
	unitPrice,
	visibleRows,
} from "./plan-addons";

function dto(overrides: Partial<PlanAddonsDto> = {}): PlanAddonsDto {
	return {
		billing: "subscription",
		extraMemory: {
			available: true,
			gb: 0,
			hourlyCentsPerGb: 0.752,
			maxGb: 2,
			monthlyCentsPerGb: 549,
			offered: true,
			periodEnd: null,
			stepGb: 1,
			unavailableReason: null,
		},
		extraServerOf: null,
		extraServers: {
			available: true,
			count: 0,
			max: 4,
			monthlyCentsEach: 1099,
			offered: true,
			periodEnd: null,
			servers: [],
			unavailableReason: null,
		},
		monthlyCents: 0,
		pendingCheckout: false,
		...overrides,
	};
}

function line(overrides: Partial<PlanAddonQuoteLine>): PlanAddonQuoteLine {
	return {
		addonId: "extra-memory",
		afterQuantity: 1,
		beforeQuantity: 0,
		dueNowCents: 0,
		kind: "none",
		monthlyChangeCents: 0,
		periodEnd: null,
		...overrides,
	};
}

function quote(lines: PlanAddonQuoteLine[], hourlyCents = 0): PlanAddonsQuote {
	return {
		after: { extraMemoryGb: 1, extraServers: 0, monthlyCents: 549 },
		before: { extraMemoryGb: 0, extraServers: 0, monthlyCents: 0 },
		dueNowCents: lines.reduce((sum, item) => sum + item.dueNowCents, 0),
		hourlyCents,
		lines,
	};
}

describe("which rows show", () => {
	test("offered add-ons show; unoffered ones only while held", () => {
		expect(visibleRows(dto())).toEqual(["memory", "servers"]);
		const notSold = dto({
			extraMemory: { ...dto().extraMemory, offered: false },
			extraServers: { ...dto().extraServers, offered: false },
		});
		expect(visibleRows(notSold)).toEqual([]);
		expect(showPlanAddons(notSold)).toBe(false);
		const held = dto({
			extraServers: { ...dto().extraServers, count: 1, offered: false },
		});
		expect(visibleRows(held)).toEqual(["memory", "servers"]);
	});

	test("a server without a bill shows nothing unless it holds add-ons", () => {
		expect(showPlanAddons(dto({ billing: "none" }))).toBe(false);
		expect(
			showPlanAddons(
				dto({ billing: "none", extraMemory: { ...dto().extraMemory, gb: 1 } })
			)
		).toBe(true);
		expect(showPlanAddons(dto({ extraServerOf: "main" }))).toBe(true);
	});
});

describe("the change of one row", () => {
	test("keeps the other add-on as it is", () => {
		const current = dto({
			extraMemory: { ...dto().extraMemory, gb: 2 },
			extraServers: { ...dto().extraServers, count: 1 },
		});
		expect(rowTarget(current, "memory", 1)).toEqual({
			extraMemoryGb: 1,
			extraServers: 1,
			removeServerIds: [],
		});
		expect(rowTarget(current, "servers", 0, ["s1"])).toEqual({
			extraMemoryGb: 2,
			extraServers: 0,
			removeServerIds: ["s1"],
		});
	});

	test("counts the servers a lower count deletes and the free slots", () => {
		const current = dto({
			extraServers: {
				...dto().extraServers,
				count: 3,
				servers: [
					{ id: "a", name: "A", status: "running" },
					{ id: "b", name: "B", status: "stopped" },
				],
			},
		});
		expect(serversToDelete(current, 2)).toBe(0);
		expect(serversToDelete(current, 1)).toBe(1);
		expect(serversToDelete(current, 0)).toBe(2);
		expect(freeSlots(current)).toBe(1);
	});

	test("buying more deletes none of the suspended servers", () => {
		const lapsed = dto({
			extraServers: {
				...dto().extraServers,
				count: 0,
				servers: [
					{ id: "a", name: "A", status: "suspended" },
					{ id: "b", name: "B", status: "suspended" },
				],
			},
		});
		expect(serversToDelete(lapsed, 0)).toBe(0);
		expect(serversToDelete(lapsed, 1)).toBe(0);
	});

	test("the stepper never hides a quantity already held", () => {
		expect(rowMax(dto(), "memory")).toBe(2);
		expect(
			rowMax(dto({ extraMemory: { ...dto().extraMemory, gb: 5 } }), "memory")
		).toBe(5);
		expect(rowMax(dto(), "servers")).toBe(4);
	});
});

describe("prices", () => {
	test("unit prices come from the DTO", () => {
		expect(unitPrice(dto(), "memory")).toBe("$5.49 per GB a month");
		expect(unitPrice(dto(), "servers")).toBe("$10.99 a month each");
		expect(unitPrice(dto({ billing: "usage" }), "memory")).toBe(
			"$0.00752 per GB per running hour"
		);
	});

	test("every kind of quote line reads as a sentence", () => {
		expect(quoteLineText(line({ kind: "none" }), "UTC")).toBe("");
		expect(
			quoteLineText(
				line({ dueNowCents: 549, kind: "checkout", monthlyChangeCents: 549 }),
				"UTC"
			)
		).toBe(
			"1 GB of extra memory: $5.49 now for the first month, at checkout, then $5.49 a month."
		);
		expect(
			quoteLineText(
				line({
					addonId: "extra-servers",
					afterQuantity: 2,
					beforeQuantity: 1,
					dueNowCents: 550,
					kind: "next_invoice",
					monthlyChangeCents: 1099,
					periodEnd: "2026-12-26T12:00:00.000Z",
				}),
				"UTC"
			)
		).toBe(
			"1 extra server to 2 extra servers: $5.50 pro rata until Dec 26, 2026, added to your next invoice. Then $10.99 a month more."
		);
		expect(
			quoteLineText(
				line({
					afterQuantity: 1,
					beforeQuantity: 2,
					dueNowCents: -275,
					kind: "next_invoice",
					monthlyChangeCents: -549,
					periodEnd: "2026-12-26T12:00:00.000Z",
				}),
				"UTC"
			)
		).toContain("a credit of $2.75 for the unused days until Dec 26, 2026");
		expect(
			quoteLineText(
				line({
					afterQuantity: 0,
					beforeQuantity: 1,
					dueNowCents: -275,
					kind: "refund",
					periodEnd: "2026-12-26T12:00:00.000Z",
				}),
				"UTC"
			)
		).toBe(
			"1 GB of extra memory removed: $2.75 refunded for the unused days until Dec 26, 2026."
		);
		expect(
			quoteLineText(
				line({
					afterQuantity: 0,
					beforeQuantity: 2,
					dueNowCents: 120,
					kind: "next_invoice",
					periodEnd: "2026-12-26T12:00:00.000Z",
				}),
				"UTC"
			)
		).toBe(
			"2 GB of extra memory removed: $1.20 is left to pay for this period, on its last invoice on Dec 26, 2026."
		);
		expect(
			quoteLineText(
				line({ afterQuantity: 0, beforeQuantity: 1, kind: "refund" }),
				"UTC"
			)
		).toBe("1 GB of extra memory removed. Nothing is charged or refunded.");
		expect(quoteLineText(line({ kind: "hourly" }), "UTC")).toContain(
			"billed per running hour"
		);
	});

	test("the end of a paid period is a date on the reader's calendar", () => {
		const refund = line({
			afterQuantity: 0,
			beforeQuantity: 1,
			dueNowCents: -275,
			kind: "refund",
			periodEnd: "2026-12-26T20:00:00.000Z",
		});
		expect(quoteLineText(refund, "Asia/Singapore")).toContain("Dec 27, 2026");
		expect(quoteLineText(refund, "America/New_York")).toContain("Dec 26, 2026");
	});

	test("the total and the confirm button say what happens to the money", () => {
		const checkout = quote([line({ dueNowCents: 549, kind: "checkout" })]);
		expect(dueNowText(checkout)).toBe("$5.49 to pay now at checkout");
		expect(confirmLabel(checkout)).toBe("Continue to checkout");
		const prorata = quote([line({ dueNowCents: 275, kind: "next_invoice" })]);
		expect(dueNowText(prorata)).toBe(
			"$2.75 pro rata charge on your next invoice"
		);
		expect(confirmLabel(prorata)).toBe("Confirm: $2.75 on next invoice");
		const credit = quote([line({ dueNowCents: -275, kind: "refund" })]);
		expect(dueNowText(credit)).toBe("$2.75 back to you for the unused days");
		expect(confirmLabel(credit)).toBe("Confirm change");
		const hourly = quote([line({ kind: "hourly" })], 0.752);
		expect(dueNowText(hourly)).toContain("$0.00752 per running hour");
		expect(monthlyAfterText(hourly)).toBe("");
		expect(monthlyAfterText(checkout)).toBe(
			"Add-ons after the change: $5.49 a month (before: $0.00)."
		);
	});
});

test("extra servers only list games the plan can run", () => {
	const games = Object.values(GAMES);
	const smallest = Object.values(PLANS).reduce((a, b) =>
		a.memoryMb <= b.memoryMb ? a : b
	);
	const runnable = extraServerGames(smallest, games);
	expect(runnable.length).toBeLessThanOrEqual(games.length);
	for (const game of runnable) {
		expect(game.minMemoryMb).toBeLessThanOrEqual(smallest.memoryMb);
	}
});
