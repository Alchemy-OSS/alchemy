import { describe, expect, it } from "bun:test";

import { EXTRA_STORAGE_ADDON, getAddon } from "./addons";
import { HOURS_PER_MONTH } from "./economics";
import {
	extraStorageGb,
	extraStorageHourlyCents,
	extraStorageMonthlyCents,
	extraStorageSentence,
	planChangeWithExtraStorage,
} from "./extra-storage";
import { GAMES } from "./games";
import { validatePlanChange } from "./plan-change";
import { PLANS, type Plan, usageRateCents } from "./plans";

/** A plan with only the fields the helpers read (sizes are not hard-coded). */
function sized(volumeGb: number, name = "Small"): Plan {
	return { ...PLANS.spark, name, volumeGb };
}

describe("extra storage catalog entry", () => {
	it("is in the catalog with its price per GB in one place", () => {
		expect(getAddon("extra-storage")).toBe(EXTRA_STORAGE_ADDON);
		expect(EXTRA_STORAGE_ADDON).toMatchObject({
			meterState: "extra_storage",
			name: "Extra storage",
			notOfferedOn: ["trial"],
			permission: "billing",
			priceMonthlyCents: 10,
			unit: "gb",
		});
		// The hourly usage price is the monthly one spread over a billing month.
		expect(EXTRA_STORAGE_ADDON.priceHourlyCents * HOURS_PER_MONTH).toBeCloseTo(
			EXTRA_STORAGE_ADDON.priceMonthlyCents,
			10
		);
		expect(usageRateCents(PLANS.spark, "extra_storage")).toBe(
			EXTRA_STORAGE_ADDON.priceHourlyCents
		);
	});

	it("prices GB from the catalog", () => {
		expect(extraStorageMonthlyCents(22)).toBe(
			22 * EXTRA_STORAGE_ADDON.priceMonthlyCents
		);
		expect(extraStorageMonthlyCents(22)).toBe(220);
		expect(extraStorageMonthlyCents(0)).toBe(0);
		expect(extraStorageMonthlyCents(-3)).toBe(0);
		expect(extraStorageHourlyCents(22) * HOURS_PER_MONTH).toBeCloseTo(220, 8);
	});
});

describe("extraStorageGb", () => {
	it("is 0 when the disk equals the included disk", () => {
		expect(extraStorageGb(40, sized(40))).toBe(0);
	});

	it("is 0 when the disk is smaller", () => {
		expect(extraStorageGb(15, sized(40))).toBe(0);
		expect(extraStorageGb(0, sized(40))).toBe(0);
	});

	it("is the GB above the included disk when larger", () => {
		expect(extraStorageGb(62, sized(40))).toBe(22);
		expect(extraStorageGb(PLANS.blaze.volumeGb, PLANS.spark)).toBe(
			PLANS.blaze.volumeGb - PLANS.spark.volumeGb
		);
	});

	it("rounds up to whole GB", () => {
		expect(extraStorageGb(62.1, sized(40))).toBe(23);
		expect(extraStorageGb(40.001, sized(40))).toBe(1);
	});
});

describe("planChangeWithExtraStorage", () => {
	const game = GAMES["minecraft-java"];
	const run = (
		dataDiskGb: number,
		current: Plan,
		target: Plan,
		allowed = true
	) =>
		planChangeWithExtraStorage({
			allowed,
			check: validatePlanChange({
				current,
				currentVolumeGb: dataDiskGb,
				game,
				location: "fsn1",
				target,
			}),
			current,
			dataDiskGb,
			target,
		});

	it("turns a disk-only refusal into a change that keeps the disk", () => {
		const result = run(PLANS.ember.volumeGb, PLANS.ember, PLANS.spark);
		expect(result.check).toEqual({
			keepsLargerVolume: true,
			ok: true,
			serverTypeChanges: true,
			volumeGrows: false,
		});
		expect(result.extraStorageGb).toBe(
			PLANS.ember.volumeGb - PLANS.spark.volumeGb
		);
	});

	it("keeps today's refusal when extra storage is not allowed", () => {
		const result = run(PLANS.ember.volumeGb, PLANS.ember, PLANS.spark, false);
		expect(result.check.ok).toBe(false);
		expect(result.check.ok ? null : result.check.code).toBe("volume_shrink");
		expect(result.extraStorageGb).toBe(0);
	});

	it("never turns other refusals into a change", () => {
		const result = run(PLANS.inferno.volumeGb, PLANS.blaze, PLANS.inferno);
		expect(result.check.ok ? null : result.check.code).toBe("not_sellable");
		expect(result.extraStorageGb).toBe(0);
	});

	it("lowers extra storage on a move to a bigger plan", () => {
		// A Spark server that kept a Blaze-sized disk moves to Ember.
		const result = run(PLANS.blaze.volumeGb, PLANS.spark, PLANS.ember);
		expect(result.check.ok).toBe(true);
		expect(result.extraStorageGb).toBe(
			PLANS.blaze.volumeGb - PLANS.ember.volumeGb
		);
	});

	it("turns extra storage off when the included disk covers the data", () => {
		const result = run(PLANS.ember.volumeGb, PLANS.spark, PLANS.blaze);
		expect(result.check).toMatchObject({ ok: true, volumeGrows: true });
		expect(result.extraStorageGb).toBe(0);
	});

	it("keeps the free retired-plan move free", () => {
		const result = run(PLANS.inferno.volumeGb, PLANS.inferno, PLANS.blaze);
		expect(result.check).toMatchObject({ keepsLargerVolume: true, ok: true });
		expect(result.extraStorageGb).toBe(0);
	});
});

describe("extraStorageSentence", () => {
	const spark = sized(40, "Spark");

	it("says what is added and what it costs", () => {
		expect(
			extraStorageSentence({
				currentExtraGb: 0,
				dataDiskGb: 62,
				extraGb: 22,
				mode: "subscription",
				target: spark,
			})
		).toBe(
			"Your data disk is 62 GB. Spark includes 40 GB, so 22 GB of extra storage is added for $2.20 a month."
		);
	});

	it("notes hourly billing in usage mode and no price without billing", () => {
		const input = {
			currentExtraGb: 0,
			dataDiskGb: 62,
			extraGb: 22,
			target: spark,
		};
		expect(extraStorageSentence({ ...input, mode: "usage" })).toBe(
			"Your data disk is 62 GB. Spark includes 40 GB, so 22 GB of extra storage is added for $2.20 a month. It is billed by the hour, awake or asleep."
		);
		expect(extraStorageSentence({ ...input, mode: "free" })).toBe(
			"Your data disk is 62 GB. Spark includes 40 GB, so the server keeps 22 GB of extra storage."
		);
	});

	it("says when it changes or goes away, and nothing when it stays", () => {
		const base = { dataDiskGb: 62, mode: "subscription" as const };
		expect(
			extraStorageSentence({
				...base,
				currentExtraGb: 47,
				extraGb: 22,
				target: spark,
			})
		).toBe(
			"Your data disk is 62 GB. Spark includes 40 GB, so extra storage changes from 47 GB to 22 GB, for $2.20 a month."
		);
		expect(
			extraStorageSentence({
				...base,
				currentExtraGb: 22,
				extraGb: 0,
				target: sized(80, "Blaze"),
			})
		).toBe(
			"Your data disk is 62 GB. Blaze includes 80 GB, so extra storage is no longer needed and is removed."
		);
		expect(
			extraStorageSentence({
				...base,
				currentExtraGb: 0,
				extraGb: 0,
				target: spark,
			})
		).toBeNull();
	});
});
