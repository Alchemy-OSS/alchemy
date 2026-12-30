/**
 * Unpaid servers (money review #2): a server suspended because billing
 * lapsed (failed payment, ended or unpaid subscription, failed usage order)
 * is deleted after a grace period, so its Volume and Floating IP stop
 * costing money. The owner is warned by email on the first day, half way
 * and on the last day. Paying at any point stops the clock.
 */

const DAY_MS = 24 * 60 * 60_000;

/** `statusMessage` of a suspended server from its payment until it starts. */
export const PAID_AGAIN_MESSAGE = "Payment received, waking up";

/** Days between the suspension and the deletion of an unpaid server. */
export const UNPAID_GRACE_DAYS = 14;

/**
 * Days after the suspension on which the owner is warned (0, 7 and 13 with
 * a 14-day grace period). Each warning is sent once.
 */
export const UNPAID_WARNING_DAYS: readonly number[] = [
	0,
	Math.floor(UNPAID_GRACE_DAYS / 2),
	UNPAID_GRACE_DAYS - 1,
];

/** Whole days since `since` (0 on the day of the suspension). */
export function unpaidDays(since: Date, now: Date): number {
	return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
}

/** When an unpaid server is deleted. */
export function unpaidDeletionAt(since: Date): Date {
	return new Date(since.getTime() + UNPAID_GRACE_DAYS * DAY_MS);
}

/**
 * The warning due now, or null: the latest warning day reached and not sent
 * yet. Earlier warning days that were missed (the loop did not run) are
 * not sent late, so the owner never gets two warnings at once.
 */
export function dueUnpaidWarning(
	since: Date,
	now: Date,
	sent: readonly number[]
): number | null {
	const days = unpaidDays(since, now);
	if (days >= UNPAID_GRACE_DAYS) {
		return null;
	}
	const reached = UNPAID_WARNING_DAYS.filter((day) => day <= days);
	const latest = reached.at(-1);
	if (latest === undefined || sent.some((day) => day >= latest)) {
		return null;
	}
	return latest;
}

/** Whether the grace period is over (the server is deleted now). */
export function unpaidGraceOver(since: Date, now: Date): boolean {
	return now.getTime() >= unpaidDeletionAt(since).getTime();
}

/** What a warning tells the owner. */
export interface UnpaidWarningInput {
	/** Days the final backup is kept; 0 = no final backup (plan or platform). */
	backupRetentionDays: number;
	deletionAt: Date;
	payUrl: string;
	serverName: string;
}

/** Plain-words subject and body of an unpaid-server warning. */
export function unpaidWarningText(input: UnpaidWarningInput): {
	subject: string;
	text: string;
} {
	const day = input.deletionAt.toISOString().slice(0, 10);
	const backup =
		input.backupRetentionDays > 0
			? `Before it is deleted we make a final backup of its files and keep it for ${input.backupRetentionDays} days. Contact support in that time if you want it back.`
			: "Its files are deleted with it and cannot be restored.";
	return {
		subject: `Your server "${input.serverName}" will be deleted on ${day} unless it is paid`,
		text: [
			`Your server "${input.serverName}" is suspended because it is no longer paid: a payment did not go through, or its subscription ended.`,
			`If it is still unpaid on ${day} (UTC), the server is deleted for good. ${backup}`,
			`To keep it, pay the open invoice, update your payment method or renew the subscription: ${input.payUrl}`,
			"As soon as the payment goes through, the server is unlocked and nothing is deleted.",
		].join("\n\n"),
	};
}
