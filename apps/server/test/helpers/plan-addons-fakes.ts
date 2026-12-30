import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	type GameServerPlanAddons,
	NO_SERVER_PLAN_ADDONS,
} from "@alchemy/db/models/game-server-plan-addons";
import {
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
} from "@alchemy/shared/plan-addons";
import { PLANS } from "@alchemy/shared/plans";

import { UNPAID_ACCOUNT_MESSAGE } from "../../src/billing/account-unpaid";
import type {
	PlanAddonPayments,
	PlanAddonSubscription,
	PlanAddonSubscriptions,
} from "../../src/billing/plan-addon-polar";
import { paymentRequired } from "../../src/lib/errors";
import { PlanAddonsService } from "../../src/services/plan-addons";
import type {
	ExtraServerRow,
	PlanAddonsStore,
} from "../../src/services/plan-addons-store";

export const NOW = new Date("2026-12-11T12:00:00.000Z");
/** Half of the month between 26 Nov and 26 Dec is still to run. */
export const PERIOD_END = new Date("2026-12-26T12:00:00.000Z");
export const SPARK = PLANS.spark;
export const GB = extraMemoryMonthlyCentsPerGb();
export const SERVER_CENTS = extraServerMonthlyCents(SPARK, "hel1");

export class FakeStore implements PlanAddonsStore {
	record: GameServerPlanAddons;
	extra: ExtraServerRow[];

	constructor(
		record: Partial<GameServerPlanAddons> = {},
		extra: ExtraServerRow[] = []
	) {
		this.record = { ...NO_SERVER_PLAN_ADDONS, ...record };
		this.extra = extra;
	}

	get() {
		return Promise.resolve(this.record);
	}

	patch(_id: string, patch: Partial<GameServerPlanAddons>) {
		this.record = { ...this.record, ...patch };
		return Promise.resolve();
	}

	extraServers() {
		return Promise.resolve(this.extra);
	}
}

export function fakePayments(unpaidUserIds: string[] = [], refundsWork = true) {
	const calls: unknown[][] = [];
	const payments: PlanAddonPayments = {
		assertCanBuy: (userId) =>
			unpaidUserIds.includes(userId)
				? Promise.reject(paymentRequired(UNPAID_ACCOUNT_MESSAGE))
				: Promise.resolve(),
		checkout: (input) => {
			calls.push(["checkout", input.addonId, input.quantity]);
			return Promise.resolve({ id: "co_1", url: "https://pay.test/co_1" });
		},
		close: (id) => {
			calls.push(["close", id]);
			return Promise.resolve();
		},
		end: (id, refund) => {
			calls.push(["end", id, refund]);
			return Promise.resolve(refundsWork);
		},
		refund: (id, cents) => {
			calls.push(["refund", id, cents]);
			return Promise.resolve(refundsWork);
		},
		setSeats: (id, seats) => {
			calls.push(["setSeats", id, seats]);
			return Promise.resolve();
		},
	};
	return { calls, payments };
}

/** Products {@link fakeSubscriptions} sells; "prod_old" is a retired one. */
const SOLD = {
	"extra-memory": "prod_mem",
	"extra-servers": "prod_srv_spark",
	other: "prod_srv_ember",
};

/** The add-on subscriptions as Polar has them now (extra memory, 1 GB). */
export function fakeSubscriptions(
	live: Record<string, Partial<PlanAddonSubscription>> = {}
) {
	const calls: string[][] = [];
	const payments: PlanAddonSubscriptions = {
		close: (id) => {
			calls.push(["close", id]);
			live[id] = { ...live[id], ending: true };
			return Promise.resolve();
		},
		current: (id) =>
			Promise.resolve({
				ending: false,
				periodEnd: PERIOD_END,
				productId: SOLD["extra-memory"],
				seats: 1,
				status: "active",
				...live[id],
			}),
		giveBack: (orderId, id) => {
			calls.push(["giveBack", orderId, id]);
			live[id] = { ...live[id], status: "canceled" };
			return Promise.resolve();
		},
		productFor: (addonId) => SOLD[addonId],
		sells: (productId) => Object.values(SOLD).includes(productId),
		stop: (id) => {
			calls.push(["stop", id]);
			live[id] = { ...live[id], status: "canceled" };
			return Promise.resolve();
		},
	};
	return { calls, live, payments };
}

export function fakeServer(
	overrides: Record<string, unknown> = {}
): GameServerDoc {
	return {
		_id: { toString: () => "507f1f77bcf86cd799439011" },
		billing: { mode: "subscription" },
		desiredState: "running",
		location: "hel1",
		name: "Main",
		planId: "spark",
		status: "active",
		trial: null,
		...overrides,
	} as unknown as GameServerDoc;
}

export function setup(
	options: {
		assertRoom?: (server: GameServerDoc) => Promise<void>;
		/** Extra servers whose deletion fails, while they are in it. */
		failDeletes?: Set<string>;
		mode?: "disabled" | "subscription" | "usage";
		offered?: (addonId: string, server: GameServerDoc) => boolean;
		payments?: PlanAddonPayments | null;
		store?: FakeStore;
		pendingJob?: boolean;
		startsPaused?: boolean;
	} = {}
) {
	const store = options.store ?? new FakeStore();
	const paid = fakePayments();
	const jobs: string[] = [];
	const deleted: string[] = [];
	const updates: unknown[] = [];
	const service = new PlanAddonsService({
		...(options.assertRoom ? { assertRoom: options.assertRoom } : {}),
		...(options.offered ? { offered: options.offered } : {}),
		deleteExtraServer: (id) => {
			if (options.failDeletes?.has(id)) {
				return Promise.reject(new Error("host down"));
			}
			deleted.push(id);
			return Promise.resolve();
		},
		now: () => NOW,
		payments: options.payments === undefined ? paid.payments : options.payments,
		platformMode: options.mode ?? "subscription",
		queue: {
			enqueue: (_id: string, action: string) => {
				jobs.push(action);
				return Promise.resolve({} as never);
			},
			hasPendingJob: () => Promise.resolve(options.pendingJob === true),
		},
		record: () => Promise.resolve(),
		serverStore: {
			update: (...args: unknown[]) => {
				updates.push(args);
				return Promise.resolve(null);
			},
		},
		startsPaused: { startsPaused: options.startsPaused === true },
		store,
	});
	return { deleted, jobs, paid, service, store, updates };
}

export const CALLER = { email: "o@example.com", id: "u1" };
