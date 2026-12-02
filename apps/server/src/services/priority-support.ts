import { GameServer } from "@alchemy/db/models/game-server.model";
import { getCatalogEntry } from "@alchemy/shared/addon-catalog";
import type { ServerStatus } from "@alchemy/shared/api";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	isPriorityMarked,
	PRIORITY_SUPPORT_ADDON_ID,
	type PriorityAccountsResponse,
	type PrioritySupportDto,
	type PrioritySupportPayWith,
} from "@alchemy/shared/priority-support";

import {
	type AddonCreditsStore,
	type CreditsSubscription,
	MemoryAddonCreditsStore,
} from "../addons/credits-renewal";
import { AddonChangeLock, PLATFORM_LOCK_CLAIMS } from "../addons/change-lock";
import { AddonPayment } from "../addons/payment";
import type { AddonPayer } from "../addons/quote";
import { NotConnectedWallet, type Wallet } from "../addons/wallet";
import { conflict } from "../lib/errors";
import {
	type AccountAddonRecord,
	type AccountAddonStore,
	MongoAccountAddonStore,
} from "./account-addons";
import {
	AccountAddonBillingState,
	observeCreditsStore,
	recordFromCredits,
} from "./priority-support-billing";
import { findUsers } from "./users";

/**
 * Priority support (`priority-support`): an account flag, on while the
 * add-on is paid through the `AddonPayment` port. It changes nothing but
 * the "Priority" mark operators see and the subject of the support e-mail
 * the panel opens (`@alchemy/shared/priority-support`).
 */

const ADDON_ID = PRIORITY_SUPPORT_ADDON_ID;

/** Statuses of servers that no longer count for the account. */
const GONE_STATUSES: ServerStatus[] = ["deleted", "deleting"];

/**
 * The catalog never offers an add-on on a trial: an account whose only
 * servers are free trial servers cannot buy priority support. An account
 * without servers may (it pays for the add-on itself).
 */
export async function accountIsTrialOnly(userId: string): Promise<boolean> {
	const live = { status: { $nin: GONE_STATUSES }, userId };
	const [trial, paid] = await Promise.all([
		GameServer.exists({ ...live, "trial.active": true }).exec(),
		GameServer.exists({ ...live, "trial.active": { $ne: true } }).exec(),
	]);
	return Boolean(trial) && !paid;
}

/** Which of `userIds` carry the priority mark now (admin lists). */
export function priorityMarkedUsers(
	userIds: readonly string[],
	store: AccountAddonStore = new MongoAccountAddonStore(),
	now: Date = new Date()
): Promise<Set<string>> {
	return store.markedAmong(ADDON_ID, userIds, now);
}

/** Names and e-mails of accounts by id (the user collection). */
export type AccountLookup = (
	ids: readonly string[]
) => Promise<Map<string, { email: string; name: string }>>;

/** The operators' list: every account that carries the mark now. */
export async function listPriorityAccounts(
	store: AccountAddonStore = new MongoAccountAddonStore(),
	users: AccountLookup = findUsers,
	now: Date = new Date()
): Promise<PriorityAccountsResponse> {
	const records = await store.listMarked(ADDON_ID, now);
	const found = await users(records.map((record) => record.userId));
	return {
		accounts: records.map((record) => {
			const user = found.get(record.userId);
			return {
				email: user?.email || null,
				name: user?.name || null,
				paidUntil: record.paidUntil?.toISOString() ?? null,
				payWith: record.payWith,
				since: record.since.toISOString(),
				userId: record.userId,
			};
		}),
	};
}

export interface PrioritySupportDeps {
	/** `BILLING_MODE` is not "disabled". */
	billingEnabled: boolean;
	/** `BILLING_MODE` itself (server-billed add-ons need it). */
	billingMode?: BillingMode;
	/** Credit-paid subscriptions (default: in memory, like the foundation). */
	credits?: AddonCreditsStore;
	/** One change at a time per account (default: shared MongoDB lease). */
	lock?: AddonChangeLock;
	/** Injected clock (tests). */
	now?: () => Date;
	/** Whether the platform sells it (default: the catalog entry is available). */
	offered?: () => boolean;
	store: AccountAddonStore;
	/** Default {@link accountIsTrialOnly}. */
	trialOnly?: (userId: string) => Promise<boolean>;
	/** The credits wallet (default: not connected yet). */
	wallet?: Wallet;
}

function payerOf(userId: string): AddonPayer {
	return { accountId: userId, serverId: null };
}

export class PrioritySupportService {
	/** The port every payment goes through (also runs the credits renewal). */
	readonly payment: AddonPayment;
	private readonly credits: AddonCreditsStore;
	private readonly deps: PrioritySupportDeps;

	constructor(deps: PrioritySupportDeps) {
		this.deps = deps;
		this.credits = observeCreditsStore(
			deps.credits ?? new MemoryAddonCreditsStore(),
			(subscription) => this.followCredits(subscription)
		);
		this.payment = new AddonPayment({
			billingState: new AccountAddonBillingState(
				deps.billingEnabled,
				undefined,
				deps.billingMode
			),
			credits: this.credits,
			lock: deps.lock ?? new AddonChangeLock(PLATFORM_LOCK_CLAIMS),
			now: () => this.now(),
			switchHandlerAddon: () =>
				Promise.reject(new Error("Account add-ons have no switch handler")),
			wallet: deps.wallet ?? new NotConnectedWallet(),
		});
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	private offered(): boolean {
		return (
			this.deps.offered?.() ?? getCatalogEntry(ADDON_ID)?.status === "available"
		);
	}

	private dto(record: AccountAddonRecord | null): PrioritySupportDto {
		return {
			marked: isPriorityMarked(record, this.now()),
			offered: this.offered(),
			on: record?.status === "on",
			paidUntil: record?.paidUntil?.toISOString() ?? null,
			payWith: record?.payWith ?? null,
		};
	}

	/**
	 * Mirrors a credit-paid subscription onto the record (renewal, payment
	 * needed, removal). A record paid with the plan is left alone.
	 */
	private async followCredits(subscription: CreditsSubscription) {
		if (subscription.addonId !== ADDON_ID) {
			return;
		}
		const record = await this.deps.store.find(subscription.accountId, ADDON_ID);
		if (record?.payWith !== "credits") {
			return;
		}
		await this.deps.store.save({
			...record,
			...recordFromCredits(subscription),
		});
	}

	async status(userId: string): Promise<PrioritySupportDto> {
		return this.dto(await this.deps.store.find(userId, ADDON_ID));
	}

	/**
	 * Switches it on and pays the first month (credits) or records it on
	 * the plan. Refuses 409 `addon_not_offered` while the catalog does not
	 * sell it or the account only has trial servers, and 409
	 * `addon_already_on` when it is on with the other way of paying. The
	 * port's own refusals pass through (`wallet_unavailable`,
	 * `wallet_insufficient`, `addon_billing_unavailable`).
	 */
	async enable(
		userId: string,
		payWith: PrioritySupportPayWith
	): Promise<PrioritySupportDto> {
		if (!this.offered()) {
			throw conflict(
				"Priority support is not offered yet",
				"addon_not_offered"
			);
		}
		const trialOnly = this.deps.trialOnly ?? accountIsTrialOnly;
		if (await trialOnly(userId)) {
			throw conflict(
				"Priority support needs a paid server on your account",
				"addon_not_offered"
			);
		}
		const record = await this.deps.store.find(userId, ADDON_ID);
		if (record?.status === "on") {
			if (record.payWith === payWith) {
				return this.dto(record);
			}
			throw conflict(
				"Priority support is already on. Switch it off first to pay another way.",
				"addon_already_on"
			);
		}
		if (payWith === "credits" && record?.payWith === "credits") {
			const resumed = await this.resumeCredits(userId);
			if (resumed) {
				return resumed;
			}
		}
		const result = await this.payment.start(
			payerOf(userId),
			ADDON_ID,
			1,
			payWith
		);
		const next: AccountAddonRecord = {
			addonId: ADDON_ID,
			paidUntil: payWith === "credits" ? result.nextChargeAt : null,
			payWith,
			since: this.now(),
			status: "on",
			userId,
		};
		await this.deps.store.save(next);
		return this.dto(next);
	}

	/**
	 * Switching it on again inside a month already paid with credits
	 * continues that subscription without a second charge; the next charge
	 * stays on its date.
	 */
	private async resumeCredits(
		userId: string
	): Promise<PrioritySupportDto | null> {
		const subscription = await this.credits.find(payerOf(userId), ADDON_ID);
		const paidAhead =
			subscription?.status === "stopped" &&
			subscription.nextChargeAt.getTime() > this.now().getTime();
		if (!(subscription && paidAhead)) {
			return null;
		}
		await this.credits.save({ ...subscription, status: "active" });
		return this.status(userId);
	}

	/**
	 * Switches it off: no further charges. Paid with credits, the mark
	 * stays until the month already paid ends (it is not refunded); paid
	 * with the plan, it ends now.
	 */
	async disable(userId: string): Promise<PrioritySupportDto> {
		const record = await this.deps.store.find(userId, ADDON_ID);
		if (record?.status !== "on") {
			return this.dto(record);
		}
		await this.payment.stop(payerOf(userId), ADDON_ID, record.payWith);
		// Credits: the stop was mirrored already; keep its paid period.
		const latest = (await this.deps.store.find(userId, ADDON_ID)) ?? record;
		const next: AccountAddonRecord = { ...latest, status: "off" };
		await this.deps.store.save(next);
		return this.dto(next);
	}
}
