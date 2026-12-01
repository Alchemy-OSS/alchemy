import { randomUUID } from "node:crypto";
import type { AddonPayWith } from "@alchemy/shared/addon-catalog";
import { addonCredits } from "@alchemy/shared/addon-prices";
import {
	BACKUP_STORAGE_ADDON_ID,
	backupStoragePayModes,
	backupStoragePrice,
	quantityChangeCents,
} from "@alchemy/shared/backup-storage";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	AddonChangeLock,
	type LockClaims,
	PLATFORM_LOCK_CLAIMS,
	platformLockClaims,
} from "../addons/change-lock";
import {
	type AddonCreditsStore,
	addMonthsUtc,
	type CreditsSubscription,
	type RenewalStep,
} from "../addons/credits-renewal";
import { MongoAddonCreditsStore } from "../addons/credits-store";
import { AddonPayment } from "../addons/payment";
import { ServerRecordBillingState } from "../addons/plan-billing";
import type { AddonPayer } from "../addons/quote";
import { NotConnectedWallet, type Wallet } from "../addons/wallet";
import { ApiHttpError, badRequest, conflict } from "../lib/errors";

/**
 * Paying for extra backup storage when its GB change, through the add-on
 * payment port (`AddonPayment`):
 *
 * - first GB: `AddonPayment.start` (plan: the usage meter bills the GB per
 *   minute from now; credits: the first month from the wallet);
 * - more or fewer GB with the plan: the new units are written now, so the
 *   meter bills them from this minute;
 * - more or fewer GB with credits: the difference for the minutes left in
 *   the paid month is charged or refunded now (`quantityChangeCents`) and
 *   the next renewal charges the new quantity;
 * - 0 GB: the plan's units are removed; with credits the minutes left are
 *   refunded and the subscription stops.
 *
 * Billing off: nothing is charged and no way of paying is recorded.
 */

export interface QuantityChange {
	/** Number of this change of the server's GB (wallet keys; never the clock). */
	changeNumber: number;
	/** How the current GB are paid (null: none, or billing was off). */
	current: AddonPayWith | null;
	fromGb: number;
	payer: AddonPayer;
	/** The way the caller asked for (needed for the first GB when there are two). */
	requested?: AddonPayWith;
	toGb: number;
}

export interface QuantityChangeResult {
	chargedCents: number;
	/** How the GB are paid after the change (null at 0 GB or with billing off). */
	payWith: AddonPayWith | null;
	refundedCents: number;
	/**
	 * Undoes what the change charged, refunded or billed, when the new GB
	 * could not be saved (Security B3: no money taken without the GB).
	 */
	revert: () => Promise<void>;
}

export interface BackupStorageBillingDeps {
	billingMode: BillingMode;
	credits: AddonCreditsStore;
	now: () => Date;
	payment: AddonPayment;
	/** The lease the monthly credits renewal runs under (one API instance at a time). */
	renewalClaims: LockClaims;
	wallet: Wallet;
}

const NOTHING: Omit<QuantityChangeResult, "payWith"> = {
	chargedCents: 0,
	refundedCents: 0,
	revert: () => Promise.resolve(),
};

/**
 * The wallet key of one change of a server's GB: the server, the add-on,
 * the change's number and its GB (Security B3: never the clock, so a
 * retried change cannot charge twice).
 */
function changeKey(input: QuantityChange): string {
	const owner = input.payer.serverId ?? input.payer.accountId;
	return `addon:${BACKUP_STORAGE_ADDON_ID}:${owner}:change-${input.changeNumber}:${input.fromGb}-${input.toGb}`;
}

function walletInsufficient(): ApiHttpError {
	return new ApiHttpError(
		402,
		"wallet_insufficient",
		"Not enough credits for the extra backup space"
	);
}

/** Name and lease of the credits renewal (`platform_locks`). */
export const CREDITS_RENEWAL_LOCK = "addon-credits-renewal";
const CREDITS_RENEWAL_LEASE_MS = 10 * 60_000;

/**
 * The default wiring: the server record for plan billing, the wallet port
 * (answers `wallet_unavailable` until the credits wallet is connected) and
 * the MongoDB store of credit-paid add-ons, renewed by the maintenance loop.
 */
export function defaultBackupStorageBilling(
	billingMode: BillingMode,
	/** Meter states live in Polar (`POLAR_LIVE_ADDON_METERS`, Security M4). */
	liveMeters: readonly string[],
	now: () => Date = () => new Date()
): BackupStorageBilling {
	const credits = new MongoAddonCreditsStore();
	const wallet = new NotConnectedWallet();
	const payment = new AddonPayment({
		// The platform mode decides whether plan-paid GB are billed at all and
		// which plan types are refused; never a fixed mode here.
		billingState: new ServerRecordBillingState({ billingMode, liveMeters }),
		credits,
		lock: new AddonChangeLock(PLATFORM_LOCK_CLAIMS),
		now,
		// Backup storage is not a switch handler add-on.
		switchHandlerAddon: () =>
			Promise.reject(new Error("backup-storage has no switch handler")),
		wallet,
	});
	return new BackupStorageBilling({
		billingMode,
		credits,
		now,
		payment,
		renewalClaims: platformLockClaims(CREDITS_RENEWAL_LEASE_MS),
		wallet,
	});
}

export class BackupStorageBilling {
	private readonly deps: BackupStorageBillingDeps;

	constructor(deps: BackupStorageBillingDeps) {
		this.deps = deps;
	}

	get billingMode(): BillingMode {
		return this.deps.billingMode;
	}

	/**
	 * One monthly credits renewal pass (`AddonPayment.renewDue`) under the
	 * renewal lease; nothing while another instance holds it. `removed`
	 * takes away an add-on whose credits ran out.
	 */
	async renewDue(
		removed: (subscription: CreditsSubscription) => Promise<void>
	): Promise<RenewalStep[]> {
		const holder = randomUUID();
		const { renewalClaims } = this.deps;
		if (!(await renewalClaims.acquire(CREDITS_RENEWAL_LOCK, holder))) {
			return [];
		}
		try {
			return await this.deps.payment.renewDue(removed);
		} finally {
			await renewalClaims
				.release(CREDITS_RENEWAL_LOCK, holder)
				.catch(() => undefined);
		}
	}

	/** Runs a whole read, pay and save of the server's GB under the add-on's change lock. */
	exclusive<T>(payer: AddonPayer, change: () => Promise<T>): Promise<T> {
		return this.deps.payment.exclusive(payer, BACKUP_STORAGE_ADDON_ID, change);
	}

	/** Puts the plan's units back to the GB before a change. */
	private async restorePlanUnits(input: QuantityChange): Promise<void> {
		if (input.fromGb === 0) {
			await this.deps.payment.stop(
				input.payer,
				BACKUP_STORAGE_ADDON_ID,
				"plan"
			);
		} else {
			await this.deps.payment.start(
				input.payer,
				BACKUP_STORAGE_ADDON_ID,
				input.fromGb,
				"plan"
			);
		}
	}

	/** Carries out a change of the add-on GB; nothing is saved here. */
	async change(input: QuantityChange): Promise<QuantityChangeResult> {
		const modes = backupStoragePayModes(this.deps.billingMode);
		if (modes.length === 0 || input.toGb === input.fromGb) {
			return { ...NOTHING, payWith: modes.length === 0 ? null : input.current };
		}
		if (input.fromGb === 0 || input.current === null) {
			return input.toGb === 0
				? { ...NOTHING, payWith: null }
				: await this.start(input, modes);
		}
		const mode = input.current;
		if (input.requested && input.requested !== mode) {
			throw badRequest(
				"Set the extra backup space to 0 GB first to change how it is paid"
			);
		}
		if (mode === "plan") {
			if (input.toGb === 0) {
				await this.deps.payment.stop(
					input.payer,
					BACKUP_STORAGE_ADDON_ID,
					"plan"
				);
				return {
					...NOTHING,
					payWith: null,
					revert: () => this.restorePlanUnits(input),
				};
			}
			await this.deps.payment.start(
				input.payer,
				BACKUP_STORAGE_ADDON_ID,
				input.toGb,
				"plan"
			);
			return {
				...NOTHING,
				payWith: "plan",
				revert: () => this.restorePlanUnits(input),
			};
		}
		return await this.changeCredits(input);
	}

	private async start(
		input: QuantityChange,
		modes: readonly AddonPayWith[]
	): Promise<QuantityChangeResult> {
		const mode = input.requested ?? (modes.length === 1 ? modes[0] : undefined);
		if (!mode) {
			throw badRequest("Choose how to pay: with the plan or with credits");
		}
		if (!modes.includes(mode)) {
			throw badRequest(
				mode === "plan"
					? "Extra backup space cannot be paid with the plan here; pay with credits"
					: "Extra backup space cannot be paid with credits here"
			);
		}
		const started = await this.deps.payment.start(
			input.payer,
			BACKUP_STORAGE_ADDON_ID,
			input.toGb,
			mode
		);
		return {
			chargedCents: started.chargedCents,
			payWith: mode,
			refundedCents: 0,
			revert: async () => {
				if (mode === "plan") {
					await this.restorePlanUnits(input);
					return;
				}
				await this.deps.payment.stop(
					input.payer,
					BACKUP_STORAGE_ADDON_ID,
					mode
				);
				if (started.chargedCents > 0) {
					await this.deps.wallet.refund(
						input.payer.accountId,
						started.chargedCents,
						`${changeKey(input)}:undo`,
						"Extra backup space not saved, refunded"
					);
				}
			},
		};
	}

	private async changeCredits(
		input: QuantityChange
	): Promise<QuantityChangeResult> {
		const { credits, payment, wallet } = this.deps;
		const subscription = await credits.find(
			input.payer,
			BACKUP_STORAGE_ADDON_ID
		);
		const live =
			subscription?.status === "active" ||
			subscription?.status === "payment_needed";
		if (!(subscription && live)) {
			throw conflict(
				"The extra backup space has no credits payment; set it to 0 GB and buy it again",
				"addon_not_on"
			);
		}
		if (input.toGb > 0) {
			// Refuses more GB than the price file allows.
			payment.quote(BACKUP_STORAGE_ADDON_ID, input.toGb, "credits");
		}
		if (subscription.status === "payment_needed" && input.toGb > input.fromGb) {
			throw conflict(
				"Add credits first: the last month of extra backup space is unpaid",
				"addon_payment_needed"
			);
		}
		const now = this.deps.now();
		const cents =
			subscription.status === "active"
				? quantityChangeCents({
						centsPerGbMonth: addonCredits(backupStoragePrice()),
						fromGb: input.fromGb,
						now,
						periodEnd: subscription.nextChargeAt,
						periodStart: addMonthsUtc(
							subscription.anchor,
							subscription.periodsCharged - 1
						),
						toGb: input.toGb,
					})
				: 0;
		const key = `${changeKey(input)}:${subscription.anchor.toISOString()}`;
		const reason = `Extra backup space ${input.fromGb} GB to ${input.toGb} GB`;
		if (cents > 0) {
			const result = await wallet.debit(
				input.payer.accountId,
				cents,
				key,
				reason
			);
			if (!result.ok) {
				throw walletInsufficient();
			}
		} else if (cents < 0) {
			await wallet.refund(input.payer.accountId, -cents, key, reason);
		}
		if (input.toGb === 0) {
			await payment.stop(input.payer, BACKUP_STORAGE_ADDON_ID, "credits");
		} else {
			await credits.save({ ...subscription, quantity: input.toGb });
		}
		return {
			chargedCents: Math.max(0, cents),
			payWith: input.toGb === 0 ? null : "credits",
			refundedCents: Math.max(0, -cents),
			revert: async () => {
				const undo = `${key}:undo`;
				if (cents > 0) {
					await wallet.refund(input.payer.accountId, cents, undo, reason);
				} else if (cents < 0) {
					await wallet.debit(input.payer.accountId, -cents, undo, reason);
				}
				await credits.save(subscription);
			},
		};
	}
}
