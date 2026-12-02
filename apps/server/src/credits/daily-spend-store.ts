import { type Hold, totalAmount } from "./holds";

/**
 * Real provider cost of the AI across all users, one record per UTC day
 * (`YYYY-MM-DD`), in micro dollars. Not credits: it counts what the model
 * provider bills us, with billing on or off. Each AI answer holds its
 * highest possible cost before it starts and settles to the real cost when
 * it ends, so concurrent answers cannot pass the cap together.
 */
export interface DailySpendRecord {
	/** When operators were told the cap was reached; null before. */
	alertedAt: Date | null;
	day: string;
	holds: Hold[];
	spentMicroUsd: number;
}

export interface DailySpendStore {
	/** Drop holds that started before `before` (answers of a process that died). */
	dropExpiredHolds: (day: string, before: Date) => Promise<void>;
	get: (day: string) => Promise<DailySpendRecord | null>;
	/**
	 * Set `alertedAt` unless it is set. True only for the one caller that
	 * set it, so operators get one alert a day.
	 */
	markAlerted: (day: string, at: Date) => Promise<boolean>;
	/**
	 * Add `hold` when spent + holds + hold stays within `capMicroUsd`
	 * (one conditional write). Creates the day's record when missing.
	 */
	reserve: (day: string, hold: Hold, capMicroUsd: number) => Promise<boolean>;
	/** Remove hold `holdId` and add `microUsd` to the day's spend (one write). */
	settle: (day: string, holdId: string, microUsd: number) => Promise<void>;
}

/** Micro dollars spent and held on a day. */
export function committedMicroUsd(
	record: Pick<DailySpendRecord, "holds" | "spentMicroUsd">
): number {
	return record.spentMicroUsd + totalAmount(record.holds);
}

/** The rule every store applies when reserving. */
export function fitsUnderCap(
	record: Pick<DailySpendRecord, "holds" | "spentMicroUsd">,
	amount: number,
	capMicroUsd: number
): boolean {
	return committedMicroUsd(record) + amount <= capMicroUsd;
}
