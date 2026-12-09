import {
	GameServer,
	type PendingUsageMeter,
	type VmRoundUp,
} from "@alchemy/db/models/game-server.model";
import {
	UsageMonth,
	type UsageMonthFields,
} from "@alchemy/db/models/usage-month.model";
import { getAddon } from "@alchemy/shared/addons";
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

/**
 * Money review #3: the monthly cap of usage billing, applied when the
 * meter claims an advance. The minutes over the cap are journaled with the
 * advance (`pendingMeter.capped`), kept on the hourly bucket for audit
 * (`cappedMinutes.<state>`) and never sent to Polar. The rule itself is in
 * `@alchemy/shared/usage-cap`.
 */

/** Minutes over the cap per meter state (`running`, `hibernated`, add-on states). */
export type CappedMinutes = Record<string, number>;

/** Applied ids kept per ledger (one advance per tick, about 9,000 a month). */
const APPLIED_KEPT = 50;

/** What a ledger needs of an advance (a journaled meter advance or a VM round-up). */
export interface CapAdvance {
	/** Add-on ids billed for these minutes. */
	addons: readonly string[];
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

/** The advance a journal entry describes. */
export function journaledAdvance(pending: PendingUsageMeter): CapAdvance {
	return {
		addons: pending.addons ?? [],
		from: new Date(pending.from),
		id: pending.id,
		minutes: pending.minutes,
		planId: pending.planId,
		state: pending.state,
		userId: pending.userId,
	};
}

/**
 * Minutes of an advance over the cap, given what the month billed so far:
 * the plan cap for running and asleep minutes, each add-on's own monthly
 * price for its minutes. Empty when nothing is capped.
 */
export function capSplit(
	advance: CapAdvance,
	ledger: LedgerLean | undefined
): CappedMinutes {
	const capped: CappedMinutes = {};
	const plan = advance.planId ? getPlan(advance.planId) : undefined;
	if (plan) {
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
	}
	for (const addonId of advance.addons) {
		const addon = getAddon(addonId);
		if (!addon) {
			continue;
		}
		const billable = billableMinutes({
			billedCents: ledger?.addonCents?.[addonId] ?? 0,
			capCents: addon.priceMonthlyCents,
			hourlyCents: addon.priceHourlyCents,
			minutes: advance.minutes,
		});
		if (billable < advance.minutes) {
			capped[addon.meterState] = advance.minutes - billable;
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
	claims: { pending: PendingUsageMeter; serverId: Types.ObjectId }[]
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
	for (const addonId of advance.addons) {
		const addon = getAddon(addonId);
		if (addon) {
			inc[`addonCents.${addonId}`] = minutesCents(
				advance.minutes - (cut[addon.meterState] ?? 0),
				addon.priceHourlyCents
			);
		}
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
