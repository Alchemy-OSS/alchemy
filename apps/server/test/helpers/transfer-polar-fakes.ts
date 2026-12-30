import { expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { UsageMonth } from "@alchemy/db/models/usage-month.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import { planInLocation } from "@alchemy/shared/location-prices";
import type {
	AcceptTransferResponse,
	OwnershipTransferResponse,
} from "@alchemy/shared/ownership-transfer";
import { PLANS } from "@alchemy/shared/plans";

import { planAddonPayments } from "../../src/billing/plan-addon-polar";
import {
	PlanAddonWebhooks,
	withPlanAddonWebhooks,
} from "../../src/billing/plan-addon-webhooks";
import {
	TransferWebhooks,
	withTransferWebhooks,
} from "../../src/billing/transfer-webhooks";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./app";

/**
 * A fake Polar that keeps the state the paid ownership transfer reads
 * back (checkouts, orders and their refunds, subscriptions), and a world
 * with an owner, the target member and another member, for the paid
 * transfer MongoDB suites. The webhooks are wrapped as the app mounts them.
 */

/** Models the paid transfer suites clear before each test. */
export const TRANSFER_MODELS = [
	ActivityLog,
	GameServer,
	PlatformLock,
	ProvisionJob,
	ServerMember,
	UsageMonth,
	UsageRecord,
];

export const DAY = 86_400_000;
export const PRODUCTS = { spark: "prod_spark", usage: "prod_usage" };
export const SPARK_CENTS = planInLocation(
	PLANS.spark,
	"hel1"
).priceMonthlyCents;

export interface FakeOrder {
	/** The checkout of a subscription's first order; null on renewals. */
	checkoutId: string | null;
	createdAt?: Date;
	id: string;
	netAmount: number;
	refundedAmount: number;
	status?: string;
	subscriptionId: string;
}

export interface FakeSubscription {
	cancelAtPeriodEnd: boolean;
	currentPeriodEnd: Date;
	customerId: string;
	endedAt: Date | null;
	id: string;
	productId: string;
	status: string;
}

/** A fake Polar with the state the transfer code reads back. */
export function fakePolar() {
	const state = {
		calls: [] as { args: Record<string, unknown>; method: string }[],
		checkoutStatus: new Map<string, string>(),
		checkouts: 0,
		failRefunds: false,
		failRevokes: false,
		orders: new Map<string, FakeOrder>(),
		subscriptions: new Map<string, FakeSubscription>(),
	};
	const record = (method: string, args: Record<string, unknown>) =>
		state.calls.push({ args, method });
	const subscription = (id: string): FakeSubscription => {
		const known = state.subscriptions.get(id);
		if (known) {
			return known;
		}
		const created: FakeSubscription = {
			cancelAtPeriodEnd: false,
			currentPeriodEnd: new Date(Date.now() + 30 * DAY),
			customerId: "cus_unknown",
			endedAt: null,
			id,
			productId: PRODUCTS.spark,
			status: "active",
		};
		state.subscriptions.set(id, created);
		return created;
	};
	const polar = {
		checkouts: {
			create: async (args: Record<string, unknown>) => {
				await Promise.resolve();
				record("checkouts.create", args);
				state.checkouts += 1;
				const id = `chk_t${state.checkouts}`;
				return { id, url: `https://polar.test/${id}` };
			},
			get: (args: { id: string }) =>
				Promise.resolve({
					id: args.id,
					status: state.checkoutStatus.get(args.id) ?? "open",
				}),
		},
		orders: {
			get: (args: { id: string }) => {
				const order = state.orders.get(args.id);
				return order
					? Promise.resolve({ ...order })
					: Promise.reject(new Error(`no order ${args.id}`));
			},
			list: (args: { subscriptionId?: string }) =>
				Promise.resolve({
					result: {
						items: [...state.orders.values()]
							.filter((order) => order.subscriptionId === args.subscriptionId)
							.map((order) => ({ ...order })),
					},
				}),
		},
		refunds: {
			create: (args: { amount: number; orderId: string }) => {
				record("refunds.create", args);
				if (state.failRefunds) {
					return Promise.reject(new Error("Polar refused the refund"));
				}
				const order = state.orders.get(args.orderId);
				if (!order || order.refundedAmount + args.amount > order.netAmount) {
					return Promise.reject(new Error("refund over the order amount"));
				}
				order.refundedAmount += args.amount;
				return Promise.resolve({ id: `ref_${state.calls.length}` });
			},
		},
		subscriptions: {
			get: (args: { id: string }) =>
				Promise.resolve({ ...subscription(args.id) }),
			revoke: (args: { id: string }) => {
				record("subscriptions.revoke", args);
				if (state.failRevokes) {
					return Promise.reject(new Error("Polar refused the revoke"));
				}
				const sub = subscription(args.id);
				sub.status = "canceled";
				sub.endedAt = new Date();
				return Promise.resolve({ ...sub });
			},
			update: (args: {
				id: string;
				subscriptionUpdate: { cancelAtPeriodEnd?: boolean };
			}) => {
				record("subscriptions.update", args);
				const sub = subscription(args.id);
				sub.cancelAtPeriodEnd = Boolean(
					args.subscriptionUpdate.cancelAtPeriodEnd
				);
				return Promise.resolve({ ...sub });
			},
		},
	} as unknown as PolarClient;
	return { polar, state };
}

export type Fake = ReturnType<typeof fakePolar>;

export async function world(mode: Exclude<BillingMode, "disabled">) {
	const fake = fakePolar();
	const t = createTestApp({
		billingMode: mode,
		config: { polarProducts: PRODUCTS },
		polar: fake.polar,
		products: PRODUCTS,
	});
	const webhooks = withTransferWebhooks(
		withPlanAddonWebhooks(
			t.deps.billing.webhookHandlers(),
			new PlanAddonWebhooks({
				payments: planAddonPayments(t.deps),
				queue: t.deps.queue,
				store: t.deps.store,
			})
		),
		new TransferWebhooks({ billing: t.deps.billing, bus: t.deps.bus })
	);
	const owner = await createUser("owner");
	const target = await createUser("target");
	const stranger = await createUser("stranger");
	const periodEnd = new Date(Date.now() + 15 * DAY);
	const server = await createGameServer(owner.id, {
		billing: {
			checkoutId: "chk_plan",
			currentPeriodEnd: periodEnd,
			meteredThrough: mode === "usage" ? new Date(Date.now() - 600_000) : null,
			mode,
			polarCustomerId: "cus_owner",
			subscriptionId: "sub_old",
		},
		planId: mode === "subscription" ? "spark" : "ember",
		status: "hibernated",
	});
	fake.state.orders.set("ord_old", {
		checkoutId: "chk_plan",
		id: "ord_old",
		netAmount: SPARK_CENTS,
		refundedAmount: 0,
		subscriptionId: "sub_old",
	});
	fake.state.subscriptions.set("sub_old", {
		cancelAtPeriodEnd: false,
		currentPeriodEnd: periodEnd,
		customerId: "cus_owner",
		endedAt: null,
		id: "sub_old",
		productId: mode === "usage" ? PRODUCTS.usage : PRODUCTS.spark,
		status: "active",
	});
	const membership = await ServerMember.create({
		invitedBy: owner.id,
		permissions: ["console.read"],
		serverId: server._id,
		userId: target.id,
	});
	await ServerMember.create({
		invitedBy: owner.id,
		permissions: ["console.read"],
		serverId: server._id,
		userId: stranger.id,
	});
	const id = server._id.toString();
	const path = `/api/servers/${id}/members/transfer`;
	const read = async (user: TestUser) => {
		const res = await t.request(user, "GET", path);
		expect(res.status).toBe(200);
		return (await res.json()) as OwnershipTransferResponse;
	};
	/** `from` (the owner now) offers the server to the member `to`. */
	const offerTo = async (from: TestUser, to: TestUser) => {
		const member = await ServerMember.findOne({
			serverId: server._id,
			userId: to.id,
		}).lean();
		const res = await t.request(from, "POST", path, {
			confirmName: "Test server",
			memberId: member?._id.toString() ?? "000000000000000000000000",
		});
		return {
			body: (await res.json()) as OwnershipTransferResponse & {
				error?: { code: string };
			},
			status: res.status,
		};
	};
	const offer = async () => {
		const res = await t.request(owner, "POST", path, {
			confirmName: "Test server",
			memberId: membership._id.toString(),
		});
		expect(res.status).toBe(201);
		return (await res.json()) as OwnershipTransferResponse;
	};
	const accept = async (user: TestUser = target) => {
		const res = await t.request(user, "POST", `${path}/accept`);
		return {
			body: (await res.json()) as AcceptTransferResponse & {
				error?: { code: string };
			},
			status: res.status,
		};
	};
	const doc = async () => await GameServer.findById(id).lean();
	return {
		accept,
		doc,
		fake,
		id,
		offer,
		offerTo,
		owner,
		path,
		periodEnd,
		read,
		stranger,
		t,
		target,
		webhooks,
	};
}

/**
 * The target paid the checkout: Polar's new subscription and its first
 * order (as the webhook payloads carry them). `renew(n)` is the paid
 * order of its n-th later period (no checkout of its own).
 */
export async function payCheckout(
	fake: Fake,
	input: {
		checkoutId: string;
		customer: TestUser;
		productId: string;
		serverId: string;
		subscriptionId: string;
	}
) {
	const doc = await GameServer.findById(input.serverId).lean();
	const metadata = {
		kind: "transfer",
		planId: doc?.planId ?? "spark",
		serverId: input.serverId,
		transferId: doc?.ownershipTransfer?.id ?? "unknown",
	};
	const currentPeriodEnd = new Date(Date.now() + 30 * DAY);
	const orderId = `ord_${input.subscriptionId}`;
	fake.state.orders.set(orderId, {
		checkoutId: input.checkoutId,
		id: orderId,
		netAmount: SPARK_CENTS,
		refundedAmount: 0,
		subscriptionId: input.subscriptionId,
	});
	fake.state.subscriptions.set(input.subscriptionId, {
		cancelAtPeriodEnd: false,
		currentPeriodEnd,
		customerId: `cus_${input.customer.name}`,
		endedAt: null,
		id: input.subscriptionId,
		productId: input.productId,
		status: "active",
	});
	const orderData = {
		checkoutId: input.checkoutId as string | null,
		customer: { externalId: input.customer.id },
		customerId: `cus_${input.customer.name}`,
		id: orderId,
		metadata,
		netAmount: SPARK_CENTS,
		productId: input.productId,
		refundedAmount: 0,
		subscription: {
			checkoutId: input.checkoutId,
			currentPeriodEnd,
			metadata,
		},
		subscriptionId: input.subscriptionId,
	};
	const order = { data: orderData } as never;
	const renew = (n = 1) => {
		const id = `${orderId}_r${n}`;
		fake.state.orders.set(id, {
			checkoutId: null,
			id,
			netAmount: SPARK_CENTS,
			refundedAmount: 0,
			subscriptionId: input.subscriptionId,
		});
		return { data: { ...orderData, checkoutId: null, id } } as never;
	};
	const active = {
		data: {
			checkoutId: input.checkoutId,
			currentPeriodEnd,
			customer: { externalId: input.customer.id },
			customerId: `cus_${input.customer.name}`,
			id: input.subscriptionId,
			metadata,
			productId: input.productId,
			status: "active",
		},
	} as never;
	return { active, order, renew };
}

export const methods = (fake: Fake, method: string) =>
	fake.state.calls.filter((call) => call.method === method);
