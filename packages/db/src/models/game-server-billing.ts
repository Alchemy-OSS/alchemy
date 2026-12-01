import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Billing fields of a game server added by the money review (30 Nov
 * 2026), kept here so `game-server.model.ts` only lists them. Every field
 * is optional: records written before it read as "not set".
 */

/** Money review #2: the final offsite backup of an unpaid server. */
export interface UnpaidFinalBackup {
	/** Agent backup id once `backup.create` answered; null while waking. */
	backupId: string | null;
	/** When the final backup step started (the wake was queued). */
	startedAt: Date;
}

export interface GameServerBillingReview {
	/**
	 * Money review #5: when the owner of a server created before the Static
	 * IP add-on was told that its Floating IP will be billed; billing starts
	 * `STATIC_IP_NOTICE_DAYS` later. Null / absent: not told yet.
	 */
	staticIpNoticeAt?: Date | null;
	/** Money review #2: the final backup step of an unpaid server. */
	unpaidFinalBackup?: UnpaidFinalBackup | null;
	/**
	 * Money review #2: when the server was suspended because billing lapsed;
	 * it is deleted `UNPAID_GRACE_DAYS` later. Cleared by a payment.
	 */
	unpaidSince?: Date | null;
	/** Money review #2: warning days (0, 7, 13) already emailed. */
	unpaidWarnings?: number[];
}

/** Schema paths of {@link GameServerBillingReview} (spread into `billing`). */
export const gameServerBillingReviewPaths = {
	staticIpNoticeAt: { default: null, type: Date },
	unpaidFinalBackup: { default: null, type: Schema.Types.Mixed },
	unpaidSince: { default: null, type: Date },
	unpaidWarnings: { default: () => [], type: [Number] },
};
