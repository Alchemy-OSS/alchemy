import type {
	GameServerFlex,
	GameServerFlexPendingCharge,
} from "@alchemy/db/models/game-server-flex";
import {
	FLEX_CHARGE_AHEAD_MS,
	FLEX_HOUR_MS,
	FLEX_IDLE_MINUTES,
	FLEX_SIZES,
	type FlexSize,
	flexHourChargeMc,
	flexMonth,
	isFlexSizeId,
} from "@alchemy/shared/flex";

/**
 * The hour ledger of a Flex server (issue #117), `billing.flex`: pure
 * functions, no I/O. An hour is written to the ledger (with its charge
 * pending) before the wallet is charged, so a crash between the two is
 * replayed with the same charge id and never charges twice.
 */

/** What these helpers read of a server. */
export interface FlexServerLike {
	autoHibernate?: { enabled?: boolean; idleMinutes?: number } | null;
	billing?: { flex?: GameServerFlex | null } | null;
	vmCreatedAt?: Date | null;
}

/** The server's Flex ledger; null for every other server. */
export function flexOf(
	server: FlexServerLike | null | undefined
): GameServerFlex | null {
	return server?.billing?.flex ?? null;
}

/** The size of a ledger; null for an unknown id (a size removed later). */
export function flexSizeOf(
	flex: Pick<GameServerFlex, "sizeId">
): FlexSize | null {
	return isFlexSizeId(flex.sizeId) ? FLEX_SIZES[flex.sizeId] : null;
}

/** The ledger of a new Flex server: nothing paid yet. */
export function newFlexLedger(sizeId: string, now: Date): GameServerFlex {
	return {
		chargedMc: 0,
		hours: 0,
		lowCreditWarnedAt: null,
		month: flexMonth(now),
		paidUntil: null,
		pending: null,
		sizeId,
		wakeHostnames: null,
	};
}

/** Whether the hour running at `now` is written to the ledger (paid or being charged). */
export function hourPaid(flex: GameServerFlex, now: Date): boolean {
	return flex.paidUntil !== null && flex.paidUntil.getTime() > now.getTime();
}

/**
 * End of the time the wallet confirmed: a pending hour does not count
 * until its charge went through (a crash or an outage left it unsettled).
 */
export function confirmedPaidUntil(flex: GameServerFlex): Date | null {
	return flex.pending ? flex.pending.before.paidUntil : flex.paidUntil;
}

/** Whether the hour running at `now` is paid and the wallet confirmed it. */
export function hourConfirmed(flex: GameServerFlex, now: Date): boolean {
	const until = confirmedPaidUntil(flex);
	return until !== null && until.getTime() > now.getTime();
}

/** `error` of a start job of a Flex server whose hour is not paid. */
export const FLEX_UNPAID_START_REASON =
	"Not started: the next Flex hour is not paid. Add credits and start it again";

/**
 * Whether `server` is a Flex server whose current hour is not paid, or
 * only by a charge the wallet has not confirmed yet: no start.
 */
export function flexUnpaid(server: FlexServerLike, now = new Date()): boolean {
	const flex = flexOf(server);
	return flex !== null && !hourConfirmed(flex, now);
}

/** Whether a running server's next hour must be paid now (shortly before it starts). */
export function nextHourDue(flex: GameServerFlex, now: Date): boolean {
	return (
		flex.paidUntil === null ||
		flex.paidUntil.getTime() - now.getTime() <= FLEX_CHARGE_AHEAD_MS
	);
}

/** Charge id of the hour starting at `start`: one charge per server and hour. */
export function flexChargeId(serverId: string, start: Date): string {
	return `flex:${serverId}:${start.toISOString()}`;
}

/** The counters of the month `at` is in (a new month starts at zero). */
export function inMonth(flex: GameServerFlex, at: Date): GameServerFlex {
	const month = flexMonth(at);
	return month === flex.month
		? flex
		: { ...flex, chargedMc: 0, hours: 0, month };
}

/**
 * The next hour, written before it is charged: it starts where the paid
 * time ends (a running server) or now (a sleeping one), costs the hourly
 * price up to the month's cap (nothing past it), and is pending until the
 * wallet confirms it.
 */
export function planNextHour(
	flex: GameServerFlex,
	size: FlexSize,
	serverId: string,
	now: Date
): { charge: GameServerFlexPendingCharge; next: GameServerFlex } {
	const start =
		flex.paidUntil && flex.paidUntil.getTime() > now.getTime()
			? flex.paidUntil
			: now;
	const counted = inMonth(flex, start);
	const amountMc = flexHourChargeMc(size, counted.chargedMc);
	const charge: GameServerFlexPendingCharge = {
		amountMc,
		before: {
			chargedMc: flex.chargedMc,
			hours: flex.hours,
			month: flex.month,
			paidUntil: flex.paidUntil,
		},
		id: flexChargeId(serverId, start),
		start,
	};
	return {
		charge,
		next: {
			...counted,
			chargedMc: counted.chargedMc + amountMc,
			hours: counted.hours + 1,
			paidUntil: new Date(start.getTime() + FLEX_HOUR_MS),
			pending: charge,
		},
	};
}

/** The ledger once its pending hour is charged (or free). */
export function settled(flex: GameServerFlex): GameServerFlex {
	return { ...flex, pending: null };
}

/** The ledger with its pending hour taken back (the wallet refused it). */
export function reverted(flex: GameServerFlex): GameServerFlex {
	const before = flex.pending?.before;
	return before
		? { ...flex, ...before, pending: null }
		: { ...flex, pending: null };
}

/** Idle minutes of a Flex server, kept within `FLEX_IDLE_MINUTES`. */
export function flexIdleMinutes(minutes: number | null | undefined): number {
	const value = minutes ?? FLEX_IDLE_MINUTES.default;
	return Math.min(
		FLEX_IDLE_MINUTES.max,
		Math.max(FLEX_IDLE_MINUTES.min, value)
	);
}

/**
 * Idle minutes before a server sleeps by itself: a Flex server always
 * sleeps (within the Flex limits), others as configured.
 */
export function idleMinutesOf(server: FlexServerLike): number {
	const configured = server.autoHibernate?.idleMinutes ?? 15;
	return flexOf(server) ? flexIdleMinutes(configured) : configured;
}

/**
 * The clock an idle server sleeps by (`idleHibernateDue`): a Flex server's
 * paid hours (it sleeps just before the next one is charged), else its
 * VM's billed hours from `vmCreatedAt`.
 */
export function idleClockOf(server: FlexServerLike): Date | null | undefined {
	const paidUntil = flexOf(server)?.paidUntil;
	return paidUntil
		? new Date(paidUntil.getTime() - FLEX_HOUR_MS)
		: server.vmCreatedAt;
}
