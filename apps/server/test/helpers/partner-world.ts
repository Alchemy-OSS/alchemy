import { expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type {
	ApiKeyScope,
	CreateApiKeyResponse,
} from "@alchemy/shared/api-keys";
import type { PartnerCheckoutResponse } from "@alchemy/shared/partner";

import type { AppConfig } from "../../src/config";
import { createTestApp, createUser, type TestUser } from "./app";
import { OPS_EMAIL, pathConfig } from "./starts-paused-world";

/** A platform that sells servers to its own customers (#105, #108). */

export const PARTNER_PATH = "/api/partner/servers";
export const PERIOD_END = new Date("2030-01-01T00:00:00.000Z");

export const PARTNER_SCOPE: ApiKeyScope = {
	ownerKey: false,
	partner: { returnOrigins: ["https://shop.test"] },
	permissions: ["power", "console.read"],
	serverIds: "created",
};

/** The fields of a normal paid create. */
export const PAID_CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	location: "hel1",
	name: "Castle",
	planId: "ember",
} as const;

export const CHECKOUT = {
	...PAID_CREATE,
	cancelUrl: "https://shop.test/cart",
	customerEmail: "buyer@example.test",
	externalRef: "order-42",
	successUrl: "https://shop.test/done?order=42",
} as const;

export interface Answer {
	body: Partial<PartnerCheckoutResponse> & {
		cancelAtPeriodEnd?: boolean;
		currentPeriodEnd?: string | null;
		error?: { code: string; message: string };
		servers?: { externalRef?: string; id: string }[];
	};
	status: number;
}

/** Polar as the partner routes use it, and what it was asked. */
function fakePolar() {
	const state = {
		cancelAtPeriodEnd: false,
		created: [] as Record<string, unknown>[],
		/** Polar does not answer a checkout lookup. */
		lookupFails: false,
		status: "active",
		updates: [] as boolean[],
	};
	const subscription = (id: string) => ({
		cancelAtPeriodEnd: state.cancelAtPeriodEnd,
		currentPeriodEnd: PERIOD_END,
		id,
		status: state.status,
	});
	const polar = {
		checkouts: {
			create: (args: Record<string, unknown>) => {
				state.created.push(args);
				const id = `chk_${state.created.length}`;
				return Promise.resolve({ id, url: `https://polar.test/${id}` });
			},
			get: ({ id }: { id: string }) =>
				state.lookupFails
					? Promise.reject(new Error("polar is down"))
					: Promise.resolve({
							expiresAt: new Date(Date.now() + 3_600_000),
							id,
							status: "open",
							url: `https://polar.test/${id}`,
						}),
		},
		subscriptions: {
			get: ({ id }: { id: string }) => Promise.resolve(subscription(id)),
			update: (args: {
				id: string;
				subscriptionUpdate: { cancelAtPeriodEnd: boolean };
			}) => {
				state.cancelAtPeriodEnd = args.subscriptionUpdate.cancelAtPeriodEnd;
				state.updates.push(state.cancelAtPeriodEnd);
				return Promise.resolve(subscription(args.id));
			},
		},
	} as unknown as PolarClient;
	return { polar, state };
}

export function partnerWorld(
	config: Partial<AppConfig> = {},
	billingMode: "disabled" | "subscription" | "usage" = "subscription"
) {
	const { polar, state } = fakePolar();
	const t = createTestApp({
		billingMode,
		config: { ...pathConfig(false), ...config },
		polar,
		products: { blaze: "prod_blaze", ember: "prod_ember" },
	});
	const mint = (user: TestUser, scope: ApiKeyScope) =>
		t.request(user, "POST", "/api/account/api-keys", {
			name: "platform",
			scope,
		});
	const key = async (user: TestUser, scope: ApiKeyScope = PARTNER_SCOPE) => {
		const response = await mint(user, scope);
		expect(response.status).toBe(201);
		return (await response.json()) as CreateApiKeyResponse;
	};
	const call = async (
		secret: string,
		method: string,
		path: string,
		body?: unknown,
		headers: Record<string, string> = {}
	): Promise<Answer> => {
		const response = await t.app.request(path, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				authorization: `Bearer ${secret}`,
				"content-type": "application/json",
				...headers,
			},
			method,
		});
		return {
			body: (await response.json()) as Answer["body"],
			status: response.status,
		};
	};
	/** Polar's `order.paid` for a server, as the outside customer paid it. */
	const pay = async (serverId: string, fields: Record<string, unknown> = {}) =>
		await t.deps.billing.webhookHandlers().onOrderPaid?.({
			data: {
				checkoutId: "chk_1",
				customer: { externalId: null },
				customerId: "cus_buyer",
				id: "ord_1",
				metadata: { serverId },
				productId: "prod_ember",
				subscription: {
					currentPeriodEnd: PERIOD_END,
					metadata: { serverId },
				},
				subscriptionId: "sub_1",
				...fields,
			},
		} as never);
	return { call, key, mint, pay, polar: state, t };
}

export const operator = (name = "ops") =>
	createUser(name, { email: OPS_EMAIL });
