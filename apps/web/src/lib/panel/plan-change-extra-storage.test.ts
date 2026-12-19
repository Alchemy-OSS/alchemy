/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { EXTRA_STORAGE_ADDON } from "@alchemy/shared/addons";
import type { GameServerDto } from "@alchemy/shared/api";
import { extraStorageMonthlyCents } from "@alchemy/shared/extra-storage";
import { GAMES } from "@alchemy/shared/games";
import { planInLocation } from "@alchemy/shared/location-prices";
import { validatePlanChange } from "@alchemy/shared/plan-change";
import {
	formatCents,
	PLAN_LIST,
	PLANS,
	type Plan,
} from "@alchemy/shared/plans";

import { ApiRequestError } from "../api-request";
import {
	extraStorageChangedGb,
	extraStorageChoiceNote,
	type PlanOption,
	planCardDescription,
	planChangeExtraStorageText,
	planChangeTotal,
	planDiff,
	planOptions,
	type ServerExtraStorage,
	serverExtraStorage,
} from "./plan-change";

const game = GAMES["minecraft-java"];
const location = "fsn1";
/** The plans as sold in this location (its disk sizes, not the defaults). */
const plansHere: Plan[] = PLAN_LIST.map((plan) =>
	planInLocation(plan, location)
);
const current = planInLocation(PLANS.ember, location);
/** A data disk 32 GB above what the current plan includes. */
const dataDiskGb = current.volumeGb + 32;

/** Plans the plain check refuses only because their disk is smaller. */
const shrinkTargets: Plan[] = plansHere.filter((plan) => {
	const check = validatePlanChange({
		current,
		currentVolumeGb: dataDiskGb,
		game,
		location,
		target: plan,
	});
	return !check.ok && check.code === "volume_shrink";
});

function server(
	overrides: Partial<GameServerDto> & {
		entry?: Partial<NonNullable<GameServerDto["addons"]>[number]> | null;
	} = {}
): Pick<GameServerDto, "addons" | "billing" | "trial"> {
	const { entry, ...rest } = overrides;
	return {
		addons:
			entry === null
				? []
				: [
						{
							available: true,
							dataDiskGb,
							id: EXTRA_STORAGE_ADDON.id,
							on: false,
							pending: false,
							quantity: 0,
							...entry,
						},
					],
		billing: { currentPeriodEnd: null, mode: "usage", subscriptionId: null },
		trial: null,
		...rest,
	};
}

const allowed: ServerExtraStorage = {
	allowed: true,
	currentExtraGb: 0,
	dataDiskGb,
};

function optionFor(
	plan: Plan,
	extraStorage: ServerExtraStorage | null
): PlanOption {
	const [option] = planOptions({
		current,
		extraStorage,
		game,
		location,
		plans: [plan],
	});
	if (!option) {
		throw new Error("no option");
	}
	return option;
}

describe("serverExtraStorage", () => {
	test("reads the extra-storage entry of the add-ons", () => {
		expect(serverExtraStorage(server())).toEqual(allowed);
		expect(
			serverExtraStorage(server({ entry: { on: true, quantity: 7 } }))
		).toEqual({ ...allowed, currentExtraGb: 7 });
	});
	test("null when the API does not send it (older APIs)", () => {
		expect(serverExtraStorage(server({ entry: null }))).toBeNull();
		expect(serverExtraStorage({ ...server(), addons: undefined })).toBeNull();
		expect(
			serverExtraStorage(server({ entry: { dataDiskGb: undefined } }))
		).toBeNull();
	});
	test("not allowed when unavailable, on a trial, or billed by subscription", () => {
		expect(
			serverExtraStorage(server({ entry: { available: false } }))?.allowed
		).toBe(false);
		expect(
			serverExtraStorage(
				server({
					trial: { deletionScheduledAt: null, freeHoursRemaining: 5 },
				})
			)?.allowed
		).toBe(false);
		expect(
			serverExtraStorage(
				server({
					billing: {
						currentPeriodEnd: null,
						mode: "subscription",
						subscriptionId: "sub",
					},
				})
			)?.allowed
		).toBe(false);
		expect(
			serverExtraStorage(
				server({
					billing: {
						currentPeriodEnd: null,
						mode: "free",
						subscriptionId: null,
					},
				})
			)?.allowed
		).toBe(true);
	});
});

describe("planOptions with extra storage", () => {
	test("there is a smaller plan to test with", () => {
		expect(shrinkTargets.length).toBeGreaterThan(0);
	});
	test("without extra storage, smaller plans stay disabled as before", () => {
		for (const plan of shrinkTargets) {
			const option = optionFor(plan, null);
			expect(option.extraStorageGb).toBe(0);
		}
		// Older APIs: the check counts the plan's own disk, as before.
		const plain = planOptions({ current, game, location, plans: PLAN_LIST });
		for (const option of plain) {
			expect(option.extraStorageGb).toBe(0);
		}
	});
	test("not allowed: a smaller plan is refused with volume_shrink", () => {
		for (const plan of shrinkTargets) {
			const option = optionFor(plan, { ...allowed, allowed: false });
			expect(option.check).toMatchObject({ code: "volume_shrink", ok: false });
			expect(option.extraStorageGb).toBe(0);
			expect(extraStorageChoiceNote(option, "usage")).toBeNull();
		}
	});
	test("allowed: a smaller plan is selectable and keeps the whole disk", () => {
		for (const plan of shrinkTargets) {
			const option = optionFor(plan, allowed);
			expect(option.check).toMatchObject({
				keepsLargerVolume: true,
				ok: true,
				volumeGrows: false,
			});
			expect(option.extraStorageGb).toBe(dataDiskGb - plan.volumeGb);
		}
	});
	test("a plan whose included disk covers the data adds nothing", () => {
		const covering = plansHere.filter((plan) => plan.volumeGb >= dataDiskGb);
		for (const plan of covering) {
			const option = optionFor(plan, allowed);
			expect(option.extraStorageGb).toBe(0);
			expect(extraStorageChoiceNote(option, "usage")).toBeNull();
		}
	});
	test("the choice note names the GB and the price from the catalog", () => {
		const plan = shrinkTargets[0] as Plan;
		const option = optionFor(plan, allowed);
		const gb = dataDiskGb - plan.volumeGb;
		expect(extraStorageChoiceNote(option, "usage")).toBe(
			`Keeps your data, +${gb} GB extra storage (${formatCents(gb * EXTRA_STORAGE_ADDON.priceMonthlyCents)} a month)`
		);
		expect(extraStorageChoiceNote(option, "free")).toBe(
			`Keeps your data, +${gb} GB extra storage`
		);
	});
});

describe("plan change dialog text", () => {
	test("the sentence and the new price come from the shared helpers", () => {
		const plan = shrinkTargets[0] as Plan;
		const option = optionFor(plan, allowed);
		const gb = dataDiskGb - plan.volumeGb;
		const price = formatCents(extraStorageMonthlyCents(gb));
		const text = planChangeExtraStorageText({
			billingMode: "usage",
			extraStorage: allowed,
			option,
		});
		expect(text?.sentence).toBe(
			`Your data disk is ${dataDiskGb} GB. ${plan.name} includes ${plan.volumeGb} GB, so ${gb} GB of extra storage is added for ${price} a month. It is billed by the hour, awake or asleep.`
		);
		expect(text?.total).toContain(`plus ${price} a month for extra storage`);
		expect(text?.sentence).not.toContain("—");
	});
	test("nothing to say when extra storage does not change", () => {
		const covering = plansHere.find((plan) => plan.volumeGb >= dataDiskGb);
		if (covering) {
			expect(
				planChangeExtraStorageText({
					billingMode: "usage",
					extraStorage: allowed,
					option: optionFor(covering, allowed),
				})
			).toBeNull();
		}
		expect(
			planChangeExtraStorageText({
				billingMode: "usage",
				extraStorage: null,
				option: undefined,
			})
		).toBeNull();
	});
	test("moving up to a plan that covers the data removes it", () => {
		const covering = plansHere.find((plan) => plan.volumeGb >= dataDiskGb);
		if (!covering) {
			return;
		}
		const withExtra = { ...allowed, currentExtraGb: 12 };
		const text = planChangeExtraStorageText({
			billingMode: "usage",
			extraStorage: withExtra,
			option: optionFor(covering, withExtra),
		});
		expect(text?.sentence).toContain("no longer needed and is removed");
		expect(text?.total).toContain("with no extra storage");
	});
	test("new monthly total adds the extra storage to the plan price", () => {
		const plan = PLANS.spark;
		expect(planChangeTotal(plan, 47, "subscription")).toBe(
			`New monthly total: ${formatCents(plan.priceMonthlyCents + extraStorageMonthlyCents(47))} a month.`
		);
		expect(planChangeTotal(plan, 47, "free")).toBeNull();
	});
	test("the data volume row shows the real disk, kept", () => {
		const plan = shrinkTargets[0] as Plan;
		const row = planDiff(current, plan, "usage", true, dataDiskGb).find(
			(r) => r.label === "Data volume"
		);
		expect(row).toMatchObject({
			direction: "same",
			from: `${dataDiskGb} GB`,
			to: `${dataDiskGb} GB (kept)`,
		});
	});
});

describe("planCardDescription", () => {
	test("says what a smaller plan does when extra storage is allowed", () => {
		const plain = { trial: null };
		expect(planCardDescription(plain, current, allowed)).toContain(
			"adds extra storage for the difference"
		);
		expect(planCardDescription(plain, current, null)).toContain(
			"smaller-disk plans aren't offered"
		);
		expect(
			planCardDescription(
				{ trial: { deletionScheduledAt: null, freeHoursRemaining: 1 } },
				current,
				allowed
			)
		).toContain("free trial");
	});
});

describe("extraStorageChangedGb", () => {
	test("reads the GB of a 409 extra_storage_changed", () => {
		expect(
			extraStorageChangedGb(
				new ApiRequestError(409, "extra_storage_changed", "changed", {
					extraStorageGb: 50,
				})
			)
		).toBe(50);
		expect(
			extraStorageChangedGb(
				new ApiRequestError(400, "plan_change_invalid", "no", {
					code: "volume_shrink",
				})
			)
		).toBeNull();
		expect(extraStorageChangedGb(new Error("x"))).toBeNull();
	});
});
