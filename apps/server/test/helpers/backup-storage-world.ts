import type { GameServerTrial } from "@alchemy/db/models/game-server.model";
import type { AddonPrice } from "@alchemy/shared/addon-prices";
import {
	BYTES_PER_GB,
	backupStoragePrice,
} from "@alchemy/shared/backup-storage";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import { PLANS } from "@alchemy/shared/plans";
import { Types } from "mongoose";

import {
	AddonChangeLock,
	memoryLockClaims,
} from "../../src/addons/change-lock";
import { MemoryAddonCreditsStore } from "../../src/addons/credits-renewal";
import { AddonPayment } from "../../src/addons/payment";
import type { AddonBillingState } from "../../src/addons/plan-billing";
import type { AddonPayer } from "../../src/addons/quote";
import type { Wallet, WalletDebitResult } from "../../src/addons/wallet";
import { ApiHttpError } from "../../src/lib/errors";
import type { logActivity } from "../../src/services/activity";
import {
	type BackupStorageServer,
	BackupStorageService,
} from "../../src/services/backup-storage";
import { BackupStorageBilling } from "../../src/services/backup-storage-billing";
import {
	MemoryBackupStorageStore,
	type StoredBackup,
} from "../../src/services/backup-storage-store";

/**
 * A backup storage service without a database for unit tests: memory
 * store, a list of backups the test sets, an injected clock, a fake wallet
 * and a fake plan billing state that records when units were written.
 */

export type ActivityInput = Parameters<typeof logActivity>[0];

export const GB = BYTES_PER_GB;
export const PRICE: AddonPrice = {
	limits: { includedGb: 10, maxGbPerServer: 1000 },
	monthlyCents: backupStoragePrice().monthlyCents,
	unit: "gb",
};
export const PERIOD_START = new Date("2026-11-01T00:00:00Z");
export const MID_PERIOD = new Date("2026-11-16T00:00:00Z");

export class FakeWallet implements Wallet {
	balanceCents = 10_000;
	readonly debits: { cents: number; key: string }[] = [];
	readonly refunds: { cents: number; key: string }[] = [];

	balance(): Promise<number> {
		return Promise.resolve(this.balanceCents);
	}

	debit(
		_accountId: string,
		cents: number,
		key: string
	): Promise<WalletDebitResult> {
		if (cents > this.balanceCents) {
			return Promise.resolve({ ok: false, reason: "insufficient" });
		}
		this.balanceCents -= cents;
		this.debits.push({ cents, key });
		return Promise.resolve({ ok: true });
	}

	refund(_accountId: string, cents: number, key: string): Promise<void> {
		this.balanceCents += cents;
		this.refunds.push({ cents, key });
		return Promise.resolve();
	}
}

export class FakeBillingState implements AddonBillingState {
	readonly writes: { at: Date; units: number }[] = [];
	private readonly clock: () => Date;

	constructor(clock: () => Date) {
		this.clock = clock;
	}

	setUnits(_payer: AddonPayer, _addonId: string, units: number): Promise<void> {
		this.writes.push({ at: this.clock(), units });
		return Promise.resolve();
	}
}

export interface World {
	activity: ActivityInput[];
	backups: StoredBackup[];
	billingState: FakeBillingState;
	clock: { now: Date };
	credits: MemoryAddonCreditsStore;
	recordGb: { gb: number; serverId: string }[];
	service: BackupStorageService;
	store: MemoryBackupStorageStore;
	wallet: FakeWallet;
}

export function world(
	options: {
		assertCanBuy?: (ownerId: string) => Promise<void>;
		billingMode?: BillingMode;
		offered?: boolean;
	} = {}
): World {
	const clock = { now: PERIOD_START };
	const now = () => clock.now;
	const wallet = new FakeWallet();
	const credits = new MemoryAddonCreditsStore();
	const billingState = new FakeBillingState(now);
	const payment = new AddonPayment({
		billingState,
		credits,
		lock: new AddonChangeLock(memoryLockClaims()),
		now,
		switchHandlerAddon: () => Promise.reject(new Error("not a switch")),
		wallet,
	});
	const store = new MemoryBackupStorageStore();
	const state: World = {
		activity: [],
		backups: [],
		billingState,
		clock,
		credits,
		recordGb: [],
		service: undefined as unknown as BackupStorageService,
		store,
		wallet,
	};
	state.service = new BackupStorageService({
		...(options.assertCanBuy ? { assertCanBuy: options.assertCanBuy } : {}),
		backups: {
			list: () => Promise.resolve(state.backups.map((b) => ({ ...b }))),
		},
		billing: new BackupStorageBilling({
			billingMode: options.billingMode ?? "usage",
			credits,
			now,
			payment,
			renewalClaims: memoryLockClaims(),
			wallet,
		}),
		loadServer: (serverId) =>
			Promise.resolve(serverId === PAID._id.toString() ? PAID : TRIAL_SERVER),
		now,
		offered: () => options.offered ?? true,
		offsiteStatus: () => ({ enabled: true, reason: null }),
		price: PRICE,
		recordActivity: (input) => {
			state.activity.push(input);
			return Promise.resolve();
		},
		store,
		writeRecordGb: (serverId, gb) => {
			state.recordGb.push({ gb, serverId });
			return Promise.resolve();
		},
	});
	return state;
}

export const PAID: BackupStorageServer = {
	_id: new Types.ObjectId("64f000000000000000000a01"),
	planId: "spark",
	trial: null,
	userId: "owner-1",
};
const TRIAL_STATE: GameServerTrial = {
	active: true,
	deletionWarnedAt: null,
	freeMinutesRemaining: 600,
	lastActiveAt: null,
	meteredThrough: null,
	upgradePlanId: null,
};
export const TRIAL_SERVER: BackupStorageServer = {
	_id: new Types.ObjectId("64f000000000000000000a02"),
	planId: "spark",
	trial: TRIAL_STATE,
	userId: "owner-2",
};
export const SPARK_KEPT = PLANS.spark.backupSlots;

export const day = (n: number) => new Date(Date.UTC(2026, 10, n, 3)).getTime();

export function remoteCopy(
	id: string,
	dayOfMonth: number,
	gb: number
): StoredBackup {
	return {
		createdAt: day(dayOfMonth),
		id,
		local: true,
		remote: true,
		sizeBytes: gb * GB,
	};
}

export async function refusal(
	promise: Promise<unknown>
): Promise<ApiHttpError> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof ApiHttpError) {
			return error;
		}
		throw error;
	}
	throw new Error("expected a refusal");
}
