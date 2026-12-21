/**
 * Flex plans (issue #117): `GameServer.billing.flex`, the hours a Flex
 * server paid from its owner's prepaid credit. Null or absent on every
 * other server. Kept here so `game-server.model.ts` only lists it.
 */

/** An hour written to the ledger whose credit charge is not confirmed yet. */
export interface GameServerFlexPendingCharge {
	/** Millicredits of the hour (0 past the monthly cap). */
	amountMc: number;
	/** The counters before this hour, restored when the charge is refused. */
	before: Pick<GameServerFlex, "chargedMc" | "hours" | "month" | "paidUntil">;
	/** Wallet charge id (`flex:<serverId>:<hour start>`): charged once. */
	id: string;
	/** Start of the hour paid. */
	start: Date;
}

export interface GameServerFlex {
	/** Millicredits charged in `month` (stops growing at the cap). */
	chargedMc: number;
	/** Hours started in `month`, the free ones past the cap included. */
	hours: number;
	/** When the owner was last warned that credit runs low; null after a top-up. */
	lowCreditWarnedAt: Date | null;
	/** UTC month the counters are for (`2026-12`). */
	month: string;
	/** End of the last paid hour; null before the first. */
	paidUntil: Date | null;
	/** An hour being charged (replayed by the meter after a crash). */
	pending: GameServerFlexPendingCharge | null;
	/** `FlexSizeId` (`@alchemy/shared/flex`). */
	sizeId: string;
	/**
	 * Asleep with wake on join by name: these hostnames point at the zone's
	 * waker, which wakes the server on a Minecraft Java join naming one of
	 * them (the handshake's host). Null: awake, or no wake on join by name.
	 */
	wakeHostnames: string[] | null;
}
