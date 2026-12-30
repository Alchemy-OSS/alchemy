import { describe, expect, it } from "bun:test";
import { BYTES_PER_GB } from "@alchemy/shared/backup-storage";

import {
	addonUnavailableText,
	initialPayWith,
	quantityPreview,
	quantityProblem,
	retentionDraft,
	retentionNote,
	ruleFromDraft,
	type SellableBackupStorage,
	sellableStorage,
	usageView,
} from "./backup-storage";

const GB = BYTES_PER_GB;

function dto(
	overrides: Partial<SellableBackupStorage> = {}
): SellableBackupStorage {
	return {
		addon: {
			available: true,
			centsPerGbMonth: 5,
			maxGb: 1000,
			payModes: ["plan", "credits"],
			payWith: null,
			reason: null,
		},
		allowance: { extraGb: 0, includedGb: 10, keptBackups: 5, totalGb: 10 },
		autoOffsite: true,
		full: false,
		keptBackupIds: [],
		offsite: { enabled: true, reason: null },
		retention: { count: 5, kind: "keep-last" },
		retentionDays: 14,
		retentionWouldRemove: [],
		usage: {
			local: { bytes: 3 * GB, count: 2 },
			offsite: { bytes: 5 * GB, count: 1 },
		},
		...overrides,
	};
}

describe("the note under the rule", () => {
	it("says that the plan's lifetime also ends the copies marked to keep", () => {
		expect(retentionNote(14)).toBe(
			"This rule never removes the newest copy or copies you mark to keep. Your plan still removes every offsite copy after 14 days, also the copies you keep."
		);
	});

	it("names no lifetime on a plan without one", () => {
		expect(retentionNote(0)).toBe(
			"This rule never removes the newest copy or copies you mark to keep."
		);
	});
});

describe("usage lines", () => {
	it("shows offsite GB of the allowance with a meter, and local backups apart", () => {
		const view = usageView(dto());
		expect(view.offsiteLabel).toBe("5 GB of 10 GB used by offsite copies");
		expect(view.offsitePercent).toBe(50);
		expect(view.keptLabel).toBe("1 of 5 kept backups");
		expect(view.localLabel).toBe(
			"3 GB in 2 local backups on the server's own disk"
		);
		expect(view.allowanceLabel).toBe("Your plan includes 10 GB.");
	});

	it("names the added GB and has no meter while GB are not limited", () => {
		expect(
			usageView(
				dto({
					allowance: {
						extraGb: 20,
						includedGb: 10,
						keptBackups: 5,
						totalGb: 30,
					},
				})
			).allowanceLabel
		).toBe("Your plan includes 10 GB, plus 20 GB you added.");
		const unlimited = usageView(
			dto({
				allowance: {
					extraGb: 0,
					includedGb: null,
					keptBackups: 5,
					totalGb: null,
				},
			})
		);
		expect(unlimited.offsitePercent).toBeNull();
		expect(unlimited.offsiteLabel).toBe("5 GB used by offsite copies");
	});

	it("reads a zero allowance with copies as full", () => {
		const view = usageView(
			dto({
				allowance: { extraGb: 0, includedGb: 0, keptBackups: 5, totalGb: 0 },
			})
		);
		expect(view.offsitePercent).toBe(100);
	});
});

describe("retention form", () => {
	const limits = { keptBackups: 5, retentionDays: 14 };

	it("turns a valid draft into a rule", () => {
		expect(
			ruleFromDraft(
				{ count: "3", dailyDays: "", kind: "keep-last", weeklyWeeks: "" },
				limits
			)
		).toEqual({ ok: true, rule: { count: 3, kind: "keep-last" } });
		expect(
			ruleFromDraft(
				{ count: "", dailyDays: "4", kind: "daily-weekly", weeklyWeeks: "2" },
				limits
			)
		).toEqual({
			ok: true,
			rule: { dailyDays: 4, kind: "daily-weekly", weeklyWeeks: 2 },
		});
	});

	it("refuses text, zero and more than the plan allows", () => {
		for (const count of ["", "abc", "0", "2.5"]) {
			expect(
				ruleFromDraft(
					{ count, dailyDays: "", kind: "keep-last", weeklyWeeks: "" },
					limits
				).ok
			).toBe(false);
		}
		const tooMany = ruleFromDraft(
			{ count: "6", dailyDays: "", kind: "keep-last", weeklyWeeks: "" },
			limits
		);
		expect(tooMany).toEqual({
			message: "This plan keeps at most 5 offsite backups.",
			ok: false,
		});
		expect(
			ruleFromDraft(
				{ count: "", dailyDays: "7", kind: "daily-weekly", weeklyWeeks: "3" },
				limits
			).ok
		).toBe(false);
		// One a day for 7 days needs 7 copies; the plan keeps 5.
		expect(
			ruleFromDraft(
				{ count: "", dailyDays: "7", kind: "daily-weekly", weeklyWeeks: "0" },
				limits
			).ok
		).toBe(false);
	});

	it("starts the form from the stored rule", () => {
		expect(retentionDraft({ count: 4, kind: "keep-last" }, 5)).toMatchObject({
			count: "4",
			kind: "keep-last",
		});
		expect(
			retentionDraft({ dailyDays: 7, kind: "daily-weekly", weeklyWeeks: 1 }, 5)
		).toMatchObject({ count: "5", dailyDays: "7", weeklyWeeks: "1" });
	});
});

describe("extra GB dialog", () => {
	it("asks how to pay only for the first GB", () => {
		expect(quantityProblem(dto(), "20", null)).toBe("Choose how to pay.");
		expect(quantityProblem(dto(), "20", "plan")).toBeNull();
		const bought = dto({
			addon: { ...dto().addon, payWith: "plan" },
			allowance: { extraGb: 20, includedGb: 10, keptBackups: 5, totalGb: 30 },
		});
		expect(quantityProblem(bought, "30", null)).toBeNull();
		expect(initialPayWith(bought)).toBe("plan");
	});

	it("refuses lowering the GB below what the offsite copies use", () => {
		const bought = dto({
			addon: { ...dto().addon, payWith: "plan" },
			allowance: { extraGb: 20, includedGb: 10, keptBackups: 5, totalGb: 30 },
			usage: {
				local: { bytes: 0, count: 0 },
				offsite: { bytes: 25 * GB, count: 3 },
			},
		});
		expect(quantityProblem(bought, "10", null)).toBe(
			"Your offsite copies use 25 GB, so the extra backup space can go down to 15 GB at the lowest. Remove offsite copies first to go lower."
		);
		expect(quantityProblem(bought, "15", null)).toBeNull();
	});

	it("refuses text and more than one server may add", () => {
		expect(quantityProblem(dto(), "lots", "plan")).toBe(
			"Enter a whole number of GB."
		);
		expect(quantityProblem(dto(), "1001", "plan")).toBe(
			"At most 1000 GB can be added to one server."
		);
	});

	it("says what the GB cost a month, and nothing about money with billing off", () => {
		expect(quantityPreview(dto(), "20")).toBe(
			"20 GB of extra backup space for $1.00 a month, 30 GB of backup space in total. A change counts from the minute you save it."
		);
		const billingOff = dto({ addon: { ...dto().addon, payModes: [] } });
		expect(quantityPreview(billingOff, "20")).toBe(
			"20 GB of extra backup space, 30 GB of backup space in total."
		);
		expect(quantityPreview(dto(), "x")).toBeNull();
	});

	it("explains why the add-on cannot be bought", () => {
		expect(addonUnavailableText("trial")).toBe(
			"Extra backup space needs a paid plan. Upgrade the plan first."
		);
		expect(addonUnavailableText(null)).toBeNull();
		// A platform that does not sell it says nothing about it.
		expect(addonUnavailableText("not_offered")).toBeNull();
	});

	it("sells extra space only when the answer has the add-on section", () => {
		expect(sellableStorage(dto())?.addon.available).toBe(true);
		const { addon: _hidden, ...withoutAddon } = dto();
		expect(sellableStorage(withoutAddon)).toBeNull();
	});
});
