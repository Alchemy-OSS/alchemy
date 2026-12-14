import { type Plan, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import {
	COMPARE_HOURS,
	COMPARE_SIZES_MB,
	type CompareHours,
	type CompareSize,
} from "@/lib/host-compare";
import { POPULAR_PLAN_ID } from "@/lib/plans-view";
import { oneOf } from "@/lib/url-param";

/**
 * The choices on the pricing page and the home hero, as they appear in the
 * address (lib/url-param.ts): `/pricing?size=large&hours=8` or `/?for=agents`.
 * Reload, Back, Forward and a shared link show the same choice; a missing or
 * unknown value reads as the default, which is never written.
 */

/** A plan as it reads in the address: "Extra Large" is `extra-large`. */
export function planSizeSlug(plan: Pick<Plan, "name">): string {
	return plan.name.trim().toLowerCase().replace(/\s+/g, "-");
}

const SIZE_SLUGS = SELLABLE_PLAN_LIST.map(planSizeSlug);

/** The sellable plan for a size slug, or undefined. */
export function planForSize(slug: string): Plan | undefined {
	return SELLABLE_PLAN_LIST.find((plan) => planSizeSlug(plan) === slug);
}

const POPULAR_PLAN = SELLABLE_PLAN_LIST.find(
	(plan) => plan.id === POPULAR_PLAN_ID
);

/** Price estimator plan, `?size=large`: starts on the popular plan. */
export const DEFAULT_SIZE = POPULAR_PLAN
	? planSizeSlug(POPULAR_PLAN)
	: (SIZE_SLUGS[0] ?? "");

export const readSize = oneOf(SIZE_SLUGS, DEFAULT_SIZE);

/** Plan table on phones, `?table-size=large`: starts on the first plan. */
export const DEFAULT_TABLE_SIZE = SIZE_SLUGS[0] ?? "";

export const readTableSize = oneOf(SIZE_SLUGS, DEFAULT_TABLE_SIZE);

/** Price estimator slider, `?hours=8`: whole hours a day, 0 to 24. */
export const DEFAULT_HOURS = "3";

export const readHours = oneOf(
	Array.from({ length: 25 }, (_, hour) => String(hour)),
	DEFAULT_HOURS
);

/** Plan cards, `?billing=usage`: monthly or hourly prices. */
export type Billing = "monthly" | "usage";

export const readBilling = oneOf<Billing>(["monthly", "usage"], "monthly");

/** Host comparison size as it reads in the address: 8192 MB is `8gb`. */
export function memorySlug(memoryMb: number): string {
	return `${memoryMb / 1024}gb`;
}

/** Host comparison size, `?compare-memory=8gb`: starts on the smallest. */
export const DEFAULT_COMPARE_MEMORY = memorySlug(COMPARE_SIZES_MB[0]);

export const readCompareMemory = oneOf(
	COMPARE_SIZES_MB.map(memorySlug),
	DEFAULT_COMPARE_MEMORY
);

/** The compared size for a memory slug (the smallest for anything else). */
export function compareSizeFor(slug: string): CompareSize {
	return (
		COMPARE_SIZES_MB.find((size) => memorySlug(size) === slug) ??
		COMPARE_SIZES_MB[0]
	);
}

/** Host comparison play time, `?compare-hours=8`: starts on one long evening. */
export const DEFAULT_COMPARE_HOURS = "3";

export const readCompareHours = oneOf(
	COMPARE_HOURS.map(String),
	DEFAULT_COMPARE_HOURS
);

/** The compared hours a day for an address value. */
export function compareHoursFor(value: string): CompareHours {
	return (
		COMPARE_HOURS.find((hours) => String(hours) === value) ??
		(Number(DEFAULT_COMPARE_HOURS) as CompareHours)
	);
}

/** Home hero audience, `?for=agents`. */
export type Audience = "humans" | "agents";

export const readAudience = oneOf<Audience>(["humans", "agents"], "humans");
