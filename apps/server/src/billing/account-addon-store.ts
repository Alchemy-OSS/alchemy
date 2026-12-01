import {
	AccountAddon,
	type AccountAddonFields,
	type AccountAddonLean,
	type AccountAddonPendingEvent,
} from "@alchemy/db/models/account-addon.model";
import { accountAddonMeter } from "@alchemy/shared/addon-meters";
import { addonMeterHourlyCents } from "@alchemy/shared/addons";

/**
 * Account add-ons paid with the plan under usage billing (priority
 * support): the rows the account meter bills, behind a port so the meter
 * and the plan billing state are tested with an in-memory store.
 */

/** One row: an account add-on with a fixed number of units for a period. */
export type AccountAddonRow = AccountAddonFields & { id: string };

export interface AccountAddonStore {
	/** The active row of an account add-on, if any. */
	active: (
		accountId: string,
		addonId: string
	) => Promise<AccountAddonRow | null>;
	/**
	 * Advances `meteredThrough` from `from` to `pending.to` and stores the
	 * advance as the pending event, only when the row still has `from` and
	 * no pending event (compare-and-set: two meters never bill a minute
	 * twice). True when this call won.
	 */
	claim: (
		id: string,
		from: Date,
		pending: AccountAddonPendingEvent
	) => Promise<boolean>;
	/** Every minute of an ended row was reported. */
	close: (id: string) => Promise<void>;
	/** Ends the active row at `at` (no-op when there is none). */
	end: (accountId: string, addonId: string, at: Date) => Promise<void>;
	/** A report failed: keep the pending event, retry at `nextAttemptAt`. */
	failed: (id: string, error: string, nextAttemptAt: Date) => Promise<void>;
	/** Rows the meter works on at `now`: active or ended, backoff elapsed. */
	meterable: (now: Date) => Promise<AccountAddonRow[]>;
	/** Opens an active row billed from `at` (the caller ended the old one). */
	open: (
		accountId: string,
		addonId: string,
		units: number,
		at: Date
	) => Promise<void>;
	/** The pending event `pendingId` was acknowledged (or written off). */
	reported: (id: string, pendingId: string) => Promise<void>;
}

/** Fields of a newly opened row. */
export function openedRow(
	accountId: string,
	addonId: string,
	units: number,
	at: Date
): AccountAddonFields {
	return {
		accountId,
		addonId,
		attempts: 0,
		endedAt: null,
		lastError: null,
		meteredThrough: at,
		nextAttemptAt: null,
		pending: null,
		startedAt: at,
		status: "active",
		units,
	};
}

const MINUTE_MS = 60_000;

/**
 * Cents a row billed between `start` and `end`: the whole minutes it
 * metered (`startedAt` to `meteredThrough`) inside the range, times its
 * units and the add-on's hourly price per unit.
 */
export function accountAddonRangeCents(
	row: Pick<
		AccountAddonFields,
		"addonId" | "meteredThrough" | "startedAt" | "units"
	>,
	start: Date,
	end: Date
): number {
	const meter = accountAddonMeter(row.addonId);
	if (!meter) {
		return 0;
	}
	const from = Math.max(row.startedAt.getTime(), start.getTime());
	const to = Math.min(row.meteredThrough.getTime(), end.getTime());
	const minutes = Math.max(0, Math.floor((to - from) / MINUTE_MS));
	return (minutes * row.units * addonMeterHourlyCents(meter.meterState)) / 60;
}

/**
 * Cents of account add-ons billed in `[start, end)` per account, so the
 * monthly usage minimum counts them like the server's own usage.
 */
export async function accountAddonCentsByUser(
	start: Date,
	end: Date
): Promise<Map<string, number>> {
	const rows = await AccountAddon.find({
		meteredThrough: { $gt: start },
		startedAt: { $lt: end },
	})
		.select({
			accountId: 1,
			addonId: 1,
			meteredThrough: 1,
			startedAt: 1,
			units: 1,
		})
		.lean<AccountAddonLean[]>()
		.exec();
	const byUser = new Map<string, number>();
	for (const row of rows) {
		const cents = accountAddonRangeCents(row, start, end);
		if (cents > 0) {
			byUser.set(row.accountId, (byUser.get(row.accountId) ?? 0) + cents);
		}
	}
	return byUser;
}

function rowOf(doc: AccountAddonLean): AccountAddonRow {
	const { _id, ...fields } = doc;
	return { ...fields, id: _id.toString() };
}

/** The MongoDB store over `account_addons`. */
export class MongoAccountAddonStore implements AccountAddonStore {
	async active(
		accountId: string,
		addonId: string
	): Promise<AccountAddonRow | null> {
		const doc = await AccountAddon.findOne({
			accountId,
			addonId,
			status: "active",
		})
			.lean<AccountAddonLean>()
			.exec();
		return doc ? rowOf(doc) : null;
	}

	async claim(
		id: string,
		from: Date,
		pending: AccountAddonPendingEvent
	): Promise<boolean> {
		const result = await AccountAddon.updateOne(
			{ _id: id, meteredThrough: from, pending: null },
			{ $set: { meteredThrough: pending.to, pending } }
		).exec();
		return result.modifiedCount === 1;
	}

	async close(id: string): Promise<void> {
		await AccountAddon.updateOne(
			{ _id: id, pending: null, status: "ended" },
			{ $set: { status: "closed" } }
		).exec();
	}

	async end(accountId: string, addonId: string, at: Date): Promise<void> {
		await AccountAddon.updateOne(
			{ accountId, addonId, status: "active" },
			{ $set: { endedAt: at, status: "ended" } }
		).exec();
	}

	async failed(id: string, error: string, nextAttemptAt: Date): Promise<void> {
		await AccountAddon.updateOne(
			{ _id: id },
			{ $inc: { attempts: 1 }, $set: { lastError: error, nextAttemptAt } }
		).exec();
	}

	async meterable(now: Date): Promise<AccountAddonRow[]> {
		const docs = await AccountAddon.find({
			$or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
			status: { $in: ["active", "ended"] },
		})
			.lean<AccountAddonLean[]>()
			.exec();
		return docs.map(rowOf);
	}

	async open(
		accountId: string,
		addonId: string,
		units: number,
		at: Date
	): Promise<void> {
		await AccountAddon.create(openedRow(accountId, addonId, units, at));
	}

	async reported(id: string, pendingId: string): Promise<void> {
		await AccountAddon.updateOne(
			{ _id: id, "pending.id": pendingId },
			{
				$set: {
					attempts: 0,
					lastError: null,
					nextAttemptAt: null,
					pending: null,
				},
			}
		).exec();
	}
}
