import { GameServer } from "@alchemy/db/models/game-server.model";
import type { VmRoundUp } from "@alchemy/db/models/game-server-billing";
import {
	UsageMonth,
	type UsageMonthFields,
} from "@alchemy/db/models/usage-month.model";
import { getPlan, usageRateCents } from "@alchemy/shared/plans";
import {
	billableMinutes,
	capMonthKey,
	cappedFromEnd,
	daysInMonth,
	minutesCents,
	monthlyCapCents,
	touchedDays,
	withDayPrice,
} from "@alchemy/shared/usage-cap";
import type { AnyBulkWriteOperation, Types } from "mongoose";

import { createLogger } from "../lib/logger";
import {
	type JournaledMeter,
	journaledAddonUnits,
	METERED_ADDONS,
	type MeteredAddon,
} from "./metered-addons";

/**
 * Money review #3: the monthly cap of usage billing, applied when the
 * meter claims an advance. The minutes over the cap are journaled with the
 * advance (`pendingMeter.capped`), kept on the hourly bucket for audit
 * (`cappedMinutes.<state>`) and never sent to Polar. The rule itself is in
 * `@alchemy/shared/usage-cap`. An add-on sold by quantity (extra storage,
 * databases) is capped at its monthly price per unit times its units.
 *
 * The cap fails closed: when the plan or a price is missing (an unknown
 * plan id, a price that is not a positive number of cents, an add-on
 * absent from the price file), every minute of that meter state is capped,
 * so nothing is billed without a cap to hold it to. The minutes stay on
 * the bucket's audit counter (`cappedMinutes.<state>`).
 */

const log = createLogger("billing.usage-cap");

/**
 * Minutes over the cap per meter state (`running`, `hibernated`, add-on
 * states). Journaled as wall minutes; the bucket's audit counter of an
 * add-on counts unit-minutes, like its billed field.
 */
export type CappedMinutes = Record<string, number>;

/** Applied ids kept per ledger (one advance per tick, about 9,000 a month). */
const APPLIED_KEPT = 50;

/** What a ledger needs of an advance (a journaled meter advance or a VM round-up). */
export interface CapAdvance {
	/** Add-on ids billed for these minutes. */
	addons: readonly string[];
	/** Units per minute of add-ons sold by quantity (absent: 1). */
	addonUnits?: Record<string, number>;
	from: Date;
	id: string;
	minutes: number;
	planId: string | null;
	state: "running" | "hibernated";
	userId: string;
}

type LedgerLean = Pick<
	UsageMonthFields,
	"addonCents" | "billedCents" | "dayPrices"
>;

function ledgerKey(serverId: Types.ObjectId, month: string): string {
	return `${serverId.toString()}:${month}`;
}

/** A billed add-on of an advance with its units (unknown ids are skipped). */
function advanceAddons(
	advance: CapAdvance
): { addon: MeteredAddon; units: number }[] {
	return METERED_ADDONS.filter((addon) =>
		advance.addons.includes(addon.id)
	).map((addon) => ({ addon, units: journaledAddonUnits(advance, addon) }));
}

/** The advance a journal entry describes. */
export function journaledAdvance(pending: JournaledMeter): CapAdvance {
	return {
		addons: pending.addons ?? [],
		...(pending.addonUnits ? { addonUnits: pending.addonUnits } : {}),
		from: new Date(pending.from),
		id: pending.id,
		minutes: pending.minutes,
		planId: pending.planId,
		state: pending.state,
		userId: pending.userId,
	};
}

/** A price the cap can hold a month to: a finite number of cents above 0. */
export function knownPrice(cents: number): boolean {
	return Number.isFinite(cents) && cents > 0;
}

/** Fail closed: every minute of a meter state without a known price is capped. */
function capAllMinutes(
	capped: CappedMinutes,
	state: string,
	advance: CapAdvance
): void {
	capped[state] = advance.minutes;
	log.error("usage cap: price missing, the minutes are not billed", {
		advanceId: advance.id,
		minutes: advance.minutes,
		planId: advance.planId,
		state,
	});
}

/**
 * Minutes of an advance over the cap, given what the month billed so far:
 * the plan cap for running and asleep minutes, each add-on's own monthly
 * price (per unit, times its units) for its minutes. Empty when nothing is
 * capped. A missing plan or price caps all the minutes of its state.
 */
export function capSplit(
	advance: CapAdvance,
	ledger: LedgerLean | undefined
): CappedMinutes {
	const capped: CappedMinutes = {};
	const plan = advance.planId ? getPlan(advance.planId) : undefined;
	if (
		plan &&
		knownPrice(plan.priceMonthlyCents) &&
		knownPrice(usageRateCents(plan, advance.state))
	) {
		const dayPrices = withDayPrice(
			ledger?.dayPrices ?? {},
			touchedDays(advance.from, advance.minutes),
			plan.priceMonthlyCents
		);
		const billable = billableMinutes({
			billedCents: ledger?.billedCents ?? 0,
			capCents: monthlyCapCents({
				currentPriceCents: plan.priceMonthlyCents,
				dayPrices,
				days: daysInMonth(advance.from),
			}),
			hourlyCents: usageRateCents(plan, advance.state),
			minutes: advance.minutes,
		});
		if (billable < advance.minutes) {
			capped[advance.state] = advance.minutes - billable;
		}
	} else {
		capAllMinutes(capped, advance.state, advance);
	}
	for (const { addon, units } of advanceAddons(advance)) {
		if (
			!(
				knownPrice(addon.meter.priceMonthlyCents) &&
				knownPrice(addon.meter.priceHourlyCents)
			)
		) {
			capAllMinutes(capped, addon.state, advance);
			continue;
		}
		const billable = billableMinutes({
			billedCents: ledger?.addonCents?.[addon.id] ?? 0,
			capCents: addon.meter.priceMonthlyCents * units,
			hourlyCents: addon.meter.priceHourlyCents * units,
			minutes: advance.minutes,
		});
		if (billable < advance.minutes) {
			capped[addon.state] = advance.minutes - billable;
		}
	}
	return capped;
}

/** Ledgers of the given servers and months, keyed `${serverId}:${month}`. */
async function loadLedgers(
	keys: { month: string; serverId: Types.ObjectId }[]
): Promise<Map<string, LedgerLean>> {
	if (keys.length === 0) {
		return new Map();
	}
	const ledgers = await UsageMonth.find({
		$or: keys.map(({ month, serverId }) => ({ month, serverId })),
	})
		.select({
			addonCents: 1,
			billedCents: 1,
			dayPrices: 1,
			month: 1,
			serverId: 1,
		})
		.lean<(LedgerLean & { month: string; serverId: Types.ObjectId })[]>()
		.exec();
	return new Map(
		ledgers.map((ledger) => [ledgerKey(ledger.serverId, ledger.month), ledger])
	);
}

/**
 * Journal the capped minutes of claimed advances (`pending.capped`) before
 * they are written: the claim and its split are stored in one write.
 */
export async function capAdvances(
	claims: { pending: JournaledMeter; serverId: Types.ObjectId }[]
): Promise<void> {
	const ledgers = await loadLedgers(
		claims.map(({ pending, serverId }) => ({
			month: capMonthKey(new Date(pending.from)),
			serverId,
		}))
	);
	for (const claim of claims) {
		const advance = journaledAdvance(claim.pending);
		const capped = capSplit(
			advance,
			ledgers.get(ledgerKey(claim.serverId, capMonthKey(advance.from)))
		);
		if (Object.keys(capped).length > 0) {
			claim.pending.capped = capped;
		}
	}
}

/** Capped minutes of each hour slice of an advance (the last minutes are capped). */
export function sliceCaps(
	slices: readonly { minutes: number }[],
	capped: CappedMinutes | undefined
): CappedMinutes[] {
	const perSlice: CappedMinutes[] = slices.map(() => ({}));
	for (const [state, minutes] of Object.entries(capped ?? {})) {
		const split = cappedFromEnd(
			slices.map((slice) => slice.minutes),
			minutes
		);
		for (const [index, value] of split.entries()) {
			const slice = perSlice[index];
			if (slice && value > 0) {
				slice[state] = value;
			}
		}
	}
	return perSlice;
}

/**
 * Capped minutes of a slice as the bucket counts them: an add-on's in
 * unit-minutes (its units per minute times the capped minutes).
 */
export function cappedUnitMinutes(
	capped: CappedMinutes,
	pending: Pick<JournaledMeter, "addonUnits">
): CappedMinutes {
	const scaled: CappedMinutes = { ...capped };
	for (const addon of METERED_ADDONS) {
		const minutes = capped[addon.state];
		if (minutes !== undefined) {
			scaled[addon.state] = minutes * journaledAddonUnits(pending, addon);
		}
	}
	return scaled;
}

/** `$inc` of a bucket's audit counters (`cappedMinutes.<state>`). */
export function cappedIncrements(
	capped: CappedMinutes
): Record<string, number> {
	return Object.fromEntries(
		Object.entries(capped)
			.filter(([, minutes]) => minutes > 0)
			.map(([state, minutes]) => [`cappedMinutes.${state}`, minutes])
	);
}

/** Ledger write of an applied advance (idempotent per advance id). */
export function ledgerOp(
	serverId: Types.ObjectId,
	advance: CapAdvance,
	capped: CappedMinutes | undefined
): AnyBulkWriteOperation<UsageMonthFields> {
	const cut = capped ?? {};
	const plan = advance.planId ? getPlan(advance.planId) : undefined;
	// `billedCents` is always incremented (by 0 for an unknown plan): an
	// empty `$inc` is rejected.
	const inc: Record<string, number> = {
		billedCents: 0,
		...cappedIncrements(cut),
	};
	const max: Record<string, number> = {};
	if (plan) {
		inc.billedCents = minutesCents(
			advance.minutes - (cut[advance.state] ?? 0),
			usageRateCents(plan, advance.state)
		);
		for (const day of touchedDays(advance.from, advance.minutes)) {
			max[`dayPrices.${day}`] = plan.priceMonthlyCents;
		}
	}
	for (const { addon, units } of advanceAddons(advance)) {
		inc[`addonCents.${addon.id}`] = minutesCents(
			advance.minutes - (cut[addon.state] ?? 0),
			addon.meter.priceHourlyCents * units
		);
	}
	return {
		updateOne: {
			filter: {
				appliedMeters: { $ne: advance.id },
				month: capMonthKey(advance.from),
				serverId,
			},
			update: {
				$inc: inc,
				...(Object.keys(max).length > 0 ? { $max: max } : {}),
				$push: {
					appliedMeters: { $each: [advance.id], $slice: -APPLIED_KEPT },
				},
				$setOnInsert: { userId: advance.userId },
			},
			upsert: true,
		},
	};
}

/** The round-up as an advance of running minutes at the hour the VM ended. */
export function roundUpAdvance(
	roundUp: Pick<VmRoundUp, "endedAt" | "id" | "planId" | "userId">,
	minutes: number
): CapAdvance {
	return {
		addons: [],
		from: new Date(roundUp.endedAt),
		id: roundUp.id,
		minutes,
		planId: roundUp.planId,
		state: "running",
		userId: roundUp.userId,
	};
}

/**
 * Capped minutes of a VM round-up, journaled on the round-up entry once
 * (compare-and-set), so a replay bills the same split. Null when another
 * meter journaled it meanwhile (the next tick reads its value).
 */
export async function roundUpCapped(
	serverId: Types.ObjectId,
	roundUp: VmRoundUp,
	minutes: number
): Promise<number | null> {
	if (typeof roundUp.capped === "number") {
		return roundUp.capped;
	}
	const advance = roundUpAdvance(roundUp, minutes);
	const ledgers = await loadLedgers([
		{ month: capMonthKey(advance.from), serverId },
	]);
	const capped =
		capSplit(
			advance,
			ledgers.get(ledgerKey(serverId, capMonthKey(advance.from)))
		).running ?? 0;
	const result = await GameServer.updateOne(
		{
			_id: serverId,
			"billing.vmRoundUps": {
				$elemMatch: { capped: { $exists: false }, id: roundUp.id },
			},
		},
		{ $set: { "billing.vmRoundUps.$.capped": capped } }
	).exec();
	return result.modifiedCount === 1 ? capped : null;
}
