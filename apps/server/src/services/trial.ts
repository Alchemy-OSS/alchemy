import { isIP } from "node:net";

import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	TrialAccount,
	type TrialAccountFields,
} from "@alchemy/db/models/trial-account.model";
import { TrialClaim } from "@alchemy/db/models/trial-claim.model";
import {
	TRIAL,
	type TrialStatusDto,
	trialSupportsGame,
} from "@alchemy/shared/trial";
import { TURNSTILE_ACTIONS } from "@alchemy/shared/turnstile";

import { canonicalEmail } from "../lib/canonical-email";
import { ipv6Prefix64, isLoopback, normalizeIp } from "../lib/client-ip";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import {
	emailClaimedElsewhere,
	endServerTrial,
	liveTrialServer,
	trialAccount,
} from "./trial-accounts";
import { meterTrials } from "./trial-metering";
import {
	DAY_MS,
	FREE_MINUTES_TOTAL,
	MINUTE_MS,
	type TrialServiceDeps,
} from "./trial-shared";
import { sweepInactiveTrials } from "./trial-sweep";

const log = createLogger("trial");

/** Metering tick (per running minute). */
export const TRIAL_TICK_MS = MINUTE_MS;
/** The inactivity sweep runs at most this often. */
const SWEEP_INTERVAL_MS = 60 * MINUTE_MS;

const PENDING_PREFIX = "pending:";
const PENDING_MARKER = /^pending:/;
/** A create holds its trial reservation at most this long. */
const PENDING_CLAIM_MS = 5 * MINUTE_MS;
const pendingStamp = (ms: number) => String(ms).padStart(15, "0");

export const trialExhausted = () =>
	new ApiHttpError(
		402,
		"trial_exhausted",
		"Your free hours are used up. Upgrade the plan to keep using this server."
	);

/**
 * Why a trial cannot start. Beyond the account status reasons: the game or
 * plan does not qualify, the (canonical) email address already started a
 * trial on another account, or the network used up its trials.
 */
export type TrialUnavailableReason =
	| NonNullable<TrialStatusDto["reason"]>
	| "game"
	| "plan";

export const trialUnavailable = (
	reason: TrialUnavailableReason,
	message: string
) => new ApiHttpError(403, "trial_unavailable", message, { reason });

/** Trials one network (IPv4 address / IPv6 /64) may start per window. */
export const TRIAL_MAX_PER_NETWORK = 2;
export const TRIAL_NETWORK_WINDOW_MS = 30 * DAY_MS;

/**
 * The network a trial is counted against: the IPv4 address, or the IPv6
 * /64 (one customer's allocation). Null when unknown or loopback (local
 * development), which skips the per-network cap.
 */
export function trialNetworkPrefix(remoteIp: string): string | null {
	const ip = normalizeIp(remoteIp);
	if (!ip || isLoopback(ip)) {
		return null;
	}
	const prefix = ipv6Prefix64(ip);
	if (prefix) {
		return `${prefix}::/64`;
	}
	return isIP(ip) === 4 ? ip : null;
}

const emailUsed = () =>
	trialUnavailable(
		"email_used",
		"A free trial was already started with this email address"
	);

const networkLimit = () =>
	trialUnavailable(
		"network_limit",
		"Free trials from this network are used up for now"
	);

const isDuplicateKey = (error: unknown): boolean =>
	(error as { code?: number } | null)?.code === 11_000;

/** Whether a trial server's owner has no free minutes left (DTO snapshot). */
export function isTrialExhausted(
	server: Pick<GameServerDoc, "trial">
): boolean {
	return (
		server.trial?.active === true &&
		(server.trial.freeMinutesRemaining ?? 0) <= 0
	);
}

/**
 * Wake gate (v4 F10): 402 `trial_exhausted` when a trial server's owner has
 * no free minutes left. Used by every way of waking.
 */
export async function assertTrialCanRun(
	server: Pick<GameServerDoc, "trial" | "userId">
): Promise<void> {
	if (!server.trial?.active) {
		return;
	}
	const account = await TrialAccount.findOne({ userId: server.userId })
		.lean<TrialAccountFields>()
		.exec();
	const remaining = account?.freeMinutesRemaining ?? FREE_MINUTES_TOTAL;
	if (remaining <= 0) {
		throw trialExhausted();
	}
}

/**
 * Free sleeping tier (v4 F10): balances, create rules, per-minute metering
 * (compare-and-set on `trial.meteredThrough`, so instances never charge a
 * minute twice), exhaustion and the inactivity deletion sweep.
 */
export class TrialService {
	private readonly deps: TrialServiceDeps;
	private timer: ReturnType<typeof setInterval> | null = null;
	private lastSweep = 0;
	/** Last exhaustion-hibernate retry per server (ms; see retryExhaustedHibernate). */
	private readonly exhaustedRetries = new Map<string, number>();
	private ticking = false;
	readonly instanceId =
		`trial:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;
	lastTickAt: Date | null = null;

	constructor(deps: TrialServiceDeps) {
		this.deps = deps;
	}

	get intervalMs(): number {
		return TRIAL_TICK_MS;
	}

	/** The user's balance (created with the full allowance on first use). */
	account(userId: string): Promise<TrialAccountFields> {
		return trialAccount(userId);
	}

	async status(user: {
		email?: string | null;
		emailVerified?: boolean | null;
		id: string;
	}): Promise<TrialStatusDto> {
		const [account, serverId] = await Promise.all([
			this.account(user.id),
			liveTrialServer(user.id),
		]);
		const hours = Math.max(0, account.freeMinutesRemaining) / 60;
		let reason: TrialStatusDto["reason"] = null;
		if (!this.deps.config.trialEnabled) {
			reason = "disabled";
		} else if (!user.emailVerified) {
			reason = "email_unverified";
		} else if (serverId) {
			reason = "already_has_trial";
		} else if (account.freeMinutesRemaining <= 0) {
			reason = "hours_exhausted";
		} else if (await emailClaimedElsewhere(user)) {
			reason = "email_used";
		}
		return {
			eligible: reason === null,
			freeHoursRemaining: Math.floor(hours * 10) / 10,
			freeHoursTotal: TRIAL.freeHours,
			reason,
			serverId,
		};
	}

	/** Create rules of a trial server (403 `trial_unavailable` / `email_unverified`, 400 `turnstile_failed`). */
	async assertCanCreate(
		user: { email?: string | null; emailVerified?: boolean | null; id: string },
		input: { gameId: string; planId: string; turnstileToken?: string },
		remoteIp: string
	): Promise<void> {
		if (!this.deps.config.trialEnabled) {
			throw trialUnavailable(
				"disabled",
				"Free trials are not offered right now"
			);
		}
		if (!user.emailVerified) {
			throw new ApiHttpError(
				403,
				"email_unverified",
				"Verify your email address to start a free trial"
			);
		}
		if (input.planId !== TRIAL.planId) {
			throw trialUnavailable(
				"plan",
				`Free trials run on the ${TRIAL.planId} plan`
			);
		}
		if (!trialSupportsGame(input.gameId)) {
			throw trialUnavailable(
				"game",
				"This game is not available as a free trial"
			);
		}
		const status = await this.status(user);
		if (status.reason === "already_has_trial") {
			throw trialUnavailable(
				"already_has_trial",
				"You already have a free trial server"
			);
		}
		if (status.reason === "hours_exhausted") {
			throw trialUnavailable("hours_exhausted", "Your free hours are used up");
		}
		await this.assertClaimable(user, remoteIp);
		await this.deps.turnstile.assert(
			input.turnstileToken,
			TURNSTILE_ACTIONS.createServer,
			remoteIp
		);
	}

	/**
	 * Abuse limits (checked again, race-safe, by {@link claim}): the
	 * canonical email may have started a trial only on this account, and the
	 * network at most TRIAL_MAX_PER_NETWORK trials of other accounts within
	 * TRIAL_NETWORK_WINDOW_MS.
	 */
	private async assertClaimable(
		user: { email?: string | null; id: string },
		remoteIp: string,
		now = new Date()
	): Promise<void> {
		if (await emailClaimedElsewhere(user)) {
			throw emailUsed();
		}
		const ipPrefix = trialNetworkPrefix(remoteIp);
		if (!ipPrefix) {
			return;
		}
		const recent = await TrialClaim.countDocuments({
			createdAt: { $gte: new Date(now.getTime() - TRIAL_NETWORK_WINDOW_MS) },
			ipPrefix,
			userId: { $ne: user.id },
		}).exec();
		if (recent >= TRIAL_MAX_PER_NETWORK) {
			throw networkLimit();
		}
	}

	/**
	 * Record the trial against the canonical email (unique index, so two
	 * accounts of one inbox racing each other start one trial). Returns
	 * whether a new claim was inserted (removed again if the create fails).
	 */
	private async recordClaim(
		user: { email?: string | null; id: string },
		remoteIp: string
	): Promise<string | null> {
		if (!user.email) {
			return null;
		}
		const email = canonicalEmail(user.email);
		try {
			const created = await TrialClaim.create({
				canonicalEmail: email,
				createdAt: new Date(),
				ipPrefix: trialNetworkPrefix(remoteIp),
				userId: user.id,
			});
			return created._id.toString();
		} catch (error) {
			if (!isDuplicateKey(error)) {
				throw error;
			}
		}
		const existing = await TrialClaim.findOne({ canonicalEmail: email })
			.select({ userId: 1 })
			.lean()
			.exec();
		if (existing && existing.userId !== user.id) {
			throw emailUsed();
		}
		return null;
	}

	/** Initial `GameServer.trial` of a new trial server. */
	async initialTrial(userId: string, now = new Date()) {
		const account = await this.account(userId);
		return {
			active: true,
			deletionWarnedAt: null,
			freeMinutesRemaining: Math.max(0, account.freeMinutesRemaining),
			lastActiveAt: now,
			meteredThrough: null,
			upgradePlanId: null,
		};
	}

	/**
	 * Reserve the user's single trial slot before the server is inserted
	 * (concurrent creates race on it). Returns the release function for a
	 * failed insert; 403 `trial_unavailable` when the slot is taken.
	 */
	async claim(
		user: { email?: string | null; id: string },
		remoteIp = ""
	): Promise<() => Promise<void>> {
		const userId = user.id;
		await this.account(userId);
		const claimId = await this.recordClaim(user, remoteIp);
		const dropClaim = async () => {
			if (claimId) {
				await TrialClaim.deleteOne({ _id: claimId }).exec();
			}
		};
		const now = Date.now();
		const marker = `${PENDING_PREFIX}${pendingStamp(now)}:${Math.random().toString(36).slice(2, 10)}`;
		const live = await liveTrialServer(userId);
		const free: Record<string, unknown>[] = [
			{ trialServerId: null },
			// A reservation whose create crashed.
			{
				trialServerId: {
					$lt: `${PENDING_PREFIX}${pendingStamp(now - PENDING_CLAIM_MS)}`,
					$regex: PENDING_MARKER,
				},
			},
		];
		if (!live) {
			// A recorded server that no longer exists.
			free.push({ trialServerId: { $not: PENDING_MARKER } });
		}
		const claimed = await TrialAccount.findOneAndUpdate(
			{ $or: free, userId },
			{ $set: { trialServerId: marker } },
			{ returnDocument: "after" }
		)
			.lean<TrialAccountFields>()
			.exec();
		if (!claimed || claimed.trialServerId !== marker) {
			await dropClaim();
			throw trialUnavailable(
				"already_has_trial",
				"You already have a free trial server"
			);
		}
		return async () => {
			await TrialAccount.updateOne(
				{ trialServerId: marker, userId },
				{ $set: { trialServerId: null } }
			).exec();
			await dropClaim();
		};
	}

	async attach(userId: string, serverId: string): Promise<void> {
		await TrialAccount.updateOne(
			{ userId },
			{ $set: { trialServerId: serverId } }
		).exec();
	}

	/** End the trial of a server (plan upgrade): it is billed normally from now on. */
	endTrial(
		server: GameServerDoc,
		/** Extra fields set in the same update (a paid upgrade's billing mode). */
		extra: Record<string, unknown> = {}
	): Promise<GameServerDoc | null> {
		return endServerTrial(this.deps.store, server, extra);
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => {
			this.tick().catch((error) =>
				log.error("trial tick failed", { error: errorMessage(error) })
			);
		}, TRIAL_TICK_MS);
		this.timer.unref?.();
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	async tick(now = new Date()): Promise<void> {
		if (this.ticking) {
			return;
		}
		this.ticking = true;
		try {
			await this.meter(now);
			if (now.getTime() - this.lastSweep >= SWEEP_INTERVAL_MS) {
				this.lastSweep = now.getTime();
				await this.sweepInactive(now);
			}
			this.lastTickAt = new Date();
		} finally {
			this.ticking = false;
		}
	}

	/** Charge every running trial server's elapsed minutes to its owner. */
	meter(now = new Date()): Promise<number> {
		return meterTrials(this.deps, this.exhaustedRetries, now);
	}

	/**
	 * Warn about and delete trial servers unused for TRIAL.inactiveDeleteDays
	 * (hibernated, no running minute). Runs under a platform lock.
	 */
	sweepInactive(
		now = new Date()
	): Promise<{ deleted: number; warned: number }> {
		return sweepInactiveTrials(this.deps, this.instanceId, now);
	}
}
