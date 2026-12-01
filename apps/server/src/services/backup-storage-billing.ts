import { addonCredits } from "@alchemy/shared/addon-prices";
import {
	BACKUP_STORAGE_ADDON_ID,
	type BackupStoragePayWith,
	backupStoragePayModes,
	backupStoragePrice,
	type PlatformBillingMode,
	quantityChangeCents,
} from "@alchemy/shared/backup-storage";

import {
	type AddonCreditsStore,
	addMonthsUtc,
	MemoryAddonCreditsStore,
} from "../addons/credits-renewal";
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
	/** How the current GB are paid (null: none, or billing was off). */
	current: BackupStoragePayWith | null;
	fromGb: number;
	payer: AddonPayer;
	/** The way the caller asked for (needed for the first GB when there are two). */
	requested?: BackupStoragePayWith;
	toGb: number;
}

export interface QuantityChangeResult {
	chargedCents: number;
	/** How the GB are paid after the change (null at 0 GB or with billing off). */
	payWith: BackupStoragePayWith | null;
	refundedCents: number;
}

export interface BackupStorageBillingDeps {
	billingMode: PlatformBillingMode;
	credits: AddonCreditsStore;
	now: () => Date;
	payment: AddonPayment;
	wallet: Wallet;
}

const NOTHING: Omit<QuantityChangeResult, "payWith"> = {
	chargedCents: 0,
	refundedCents: 0,
};

function walletInsufficient(): ApiHttpError {
	return new ApiHttpError(
		402,
		"wallet_insufficient",
		"Not enough credits for the extra backup space"
	);
}

/**
 * The default wiring: the server record for plan billing, the wallet port
 * (answers `wallet_unavailable` until the credits wallet is connected) and
 * an in-memory credits store until a MongoDB one exists (see the report).
 */
export function defaultBackupStorageBilling(
	billingMode: PlatformBillingMode,
	now: () => Date = () => new Date()
): BackupStorageBilling {
	const credits = new MemoryAddonCreditsStore();
	const wallet = new NotConnectedWallet();
	const payment = new AddonPayment({
		// The platform mode decides whether plan-paid GB are billed at all and
		// which plan types are refused; never a fixed mode here.
		billingState: new ServerRecordBillingState({ billingMode }),
		credits,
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
		wallet,
	});
}

export class BackupStorageBilling {
	private readonly deps: BackupStorageBillingDeps;

	constructor(deps: BackupStorageBillingDeps) {
		this.deps = deps;
	}

	get billingMode(): PlatformBillingMode {
		return this.deps.billingMode;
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
				return { ...NOTHING, payWith: null };
			}
			await this.deps.payment.start(
				input.payer,
				BACKUP_STORAGE_ADDON_ID,
				input.toGb,
				"plan"
			);
			return { ...NOTHING, payWith: "plan" };
		}
		return await this.changeCredits(input);
	}

	private async start(
		input: QuantityChange,
		modes: readonly BackupStoragePayWith[]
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
		const key = `addon:${BACKUP_STORAGE_ADDON_ID}:${input.payer.serverId ?? input.payer.accountId}:change:${now.toISOString()}:${input.fromGb}-${input.toGb}`;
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
		};
	}
}
