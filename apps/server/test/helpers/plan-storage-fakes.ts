import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	type GameServerPlanStorage,
	NO_SERVER_PLAN_STORAGE,
} from "@alchemy/db/models/game-server-plan-storage";

import { UNPAID_ACCOUNT_MESSAGE } from "../../src/billing/account-unpaid";
import type {
	PlanStoragePayments,
	PlanStorageSubscription,
} from "../../src/billing/plan-storage-polar";
import { paymentRequired } from "../../src/lib/errors";
import {
	PlanStorageService,
	type PlanStorageServiceDeps,
} from "../../src/services/plan-storage";
import type {
	PlanStorageCondition,
	PlanStorageStore,
} from "../../src/services/plan-storage-store";
import { fakeServer, NOW, PERIOD_END } from "./plan-addons-fakes";

/** An invented price for tests: extra storage has none yet. */
export const TEST_CENTS_PER_GB = 10;
export const SUB = "sub_storage";

export class FakeStorageStore implements PlanStorageStore {
	record: GameServerPlanStorage;

	constructor(record: Partial<GameServerPlanStorage> = {}) {
		this.record = { ...NO_SERVER_PLAN_STORAGE, ...record };
	}

	get() {
		return Promise.resolve(this.record);
	}

	patch(
		_id: string,
		patch: Partial<GameServerPlanStorage>,
		when: PlanStorageCondition = {}
	) {
		const holds = Object.entries(when).every(
			([key, value]) =>
				this.record[key as keyof GameServerPlanStorage] === value
		);
		if (holds) {
			this.record = { ...this.record, ...patch };
		}
		return Promise.resolve(holds);
	}
}

/** A record with `gb` paid and on the disk. */
export const paidStorage = (
	gb: number,
	extra: Partial<GameServerPlanStorage> = {}
): Partial<GameServerPlanStorage> => ({
	diskGb: gb,
	gb,
	periodEnd: PERIOD_END,
	subscriptionId: SUB,
	...extra,
});

export function fakeStoragePayments(
	live: Partial<PlanStorageSubscription> = {}
) {
	const calls: unknown[][] = [];
	const state = {
		live: {
			ending: false,
			periodEnd: PERIOD_END,
			seats: 0,
			status: "active",
			...live,
		} as PlanStorageSubscription,
		raiseFails: false,
		unpaidAccount: false,
	};
	const payments: PlanStoragePayments = {
		assertCanBuy: () =>
			state.unpaidAccount
				? Promise.reject(paymentRequired(UNPAID_ACCOUNT_MESSAGE))
				: Promise.resolve(),
		checkout: ({ gb }) => {
			calls.push(["checkout", gb]);
			return Promise.resolve({ id: "co_1", url: "https://pay.test/co_1" });
		},
		current: () => Promise.resolve(state.live),
		end: (id) => {
			calls.push(["end", id]);
			return Promise.resolve();
		},
		giveBack: (orderId, id) => {
			calls.push(["giveBack", orderId, id]);
			return Promise.resolve();
		},
		raise: (id, gb) => {
			calls.push(["raise", id, gb]);
			return state.raiseFails
				? Promise.reject(new Error("card declined"))
				: Promise.resolve();
		},
	};
	return { calls, payments, state };
}

/** A queue and server store that write down what they are asked. */
export function fakeMachine(
	options: { pendingJob?: boolean; startsPaused?: boolean } = {}
) {
	const jobs: string[] = [];
	const updates: Record<string, unknown>[] = [];
	return {
		jobs,
		queue: {
			enqueue: (_id: string, action: string) => {
				jobs.push(action);
				return Promise.resolve({} as never);
			},
			hasPendingJob: () => Promise.resolve(options.pendingJob === true),
			startsPaused: options.startsPaused === true,
		},
		store: {
			update: (...args: unknown[]) => {
				const [, update] = args as [string, { $set: Record<string, unknown> }];
				updates.push(update.$set);
				return Promise.resolve(null);
			},
		},
		updates,
	};
}

/** A customer server on Azure, on a paid monthly plan. */
export const storageServer = (
	overrides: Record<string, unknown> = {}
): GameServerDoc =>
	fakeServer({
		billing: { mode: "subscription", subscriptionId: "sub_plan" },
		location: "southeastasia",
		...overrides,
	});

export function storageSetup(
	options: {
		deps?: Partial<PlanStorageServiceDeps>;
		live?: Partial<PlanStorageSubscription>;
		machine?: Parameters<typeof fakeMachine>[0];
		record?: Partial<GameServerPlanStorage>;
	} = {}
) {
	const store = new FakeStorageStore(options.record);
	const polar = fakeStoragePayments({
		seats: options.record?.gb ?? 0,
		...options.live,
	});
	const machine = fakeMachine(options.machine);
	const service = new PlanStorageService({
		centsPerGb: TEST_CENTS_PER_GB,
		growable: () => true,
		now: () => NOW,
		offered: true,
		payments: polar.payments,
		platformMode: "subscription",
		queue: machine.queue,
		record: () => Promise.resolve(),
		serverStore: machine.store,
		store,
		...options.deps,
	});
	return { ...machine, polar, service, storage: store };
}
