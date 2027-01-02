import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import { RUN_TAG } from "./run";

/** Never another address: this code may only reach the sandbox. */
const SANDBOX_API = "https://sandbox-api.polar.sh";
const API_VERSION = "2026-10";
const TOKEN_KEY = "E2E_POLAR_SANDBOX_TOKEN";
/** Metadata key of the products a run makes. */
const RUN_KEY = "alchemyE2eRun";
const MAX_TRIES = 5;
const TOO_MANY_REQUESTS = 429;
const RETRY_MS = 5000;

/** The events Alchemy handles (`apps/server/src/billing`). */
const WEBHOOK_EVENTS = [
	"order.paid",
	"order.refunded",
	"order.updated",
	"subscription.active",
	"subscription.canceled",
	"subscription.revoked",
	"subscription.uncanceled",
	"subscription.updated",
];

const IdSchema = z.object({ id: z.string() });

const CheckoutSchema = z.object({
	client_secret: z.string(),
	customer_billing_address: z
		.object({
			city: z.string().nullish(),
			country: z.string().nullish(),
			line1: z.string().nullish(),
			postal_code: z.string().nullish(),
			state: z.string().nullish(),
		})
		.nullish(),
	customer_name: z.string().nullish(),
	id: z.string(),
	is_payment_form_required: z.boolean(),
	status: z.string(),
});
export type Checkout = z.infer<typeof CheckoutSchema>;

const SubscriptionSchema = z.object({
	cancel_at_period_end: z.boolean(),
	id: z.string(),
	metadata: z.record(z.string(), z.unknown()),
	product_id: z.string(),
	status: z.string(),
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

const OrderSchema = z.object({
	id: z.string(),
	net_amount: z.number(),
	paid: z.boolean(),
	refunded_amount: z.number(),
	status: z.string(),
	total_amount: z.number(),
});

const RefundSchema = z.object({
	amount: z.number(),
	order_id: z.string(),
	status: z.string(),
});

const CustomerSchema = z.object({
	email: z.string().nullish(),
	id: z.string(),
});

const EndpointSchema = z.object({ id: z.string(), name: z.string().nullish() });

interface Call {
	body?: unknown;
	method?: "DELETE" | "GET" | "PATCH" | "POST";
	query?: Record<string, string>;
}

/**
 * Small client for Polar's sandbox API. Everything it changes was made by
 * this run: the callers pass only ids they made or found by the run's tag.
 */
export class PolarSandbox {
	readonly token: string;

	constructor() {
		if (process.env.POLAR_SERVER !== "sandbox") {
			throw new Error("POLAR_SERVER must be sandbox: this pays and refunds");
		}
		const token = process.env[TOKEN_KEY]?.trim();
		if (!token) {
			throw new Error(`${TOKEN_KEY} is not set`);
		}
		this.token = token;
	}

	/** Keeps the token out of the processes started from here. */
	static forgetToken(): void {
		delete process.env[TOKEN_KEY];
	}

	private async call(path: string, options: Call = {}): Promise<unknown> {
		const { body, method = "GET", query } = options;
		const url = new URL(path, SANDBOX_API);
		url.search = new URLSearchParams(query).toString();
		for (let attempt = 1; ; attempt += 1) {
			const response = await fetch(url, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					Authorization: `Bearer ${this.token}`,
					"Content-Type": "application/json",
					"Polar-Version": API_VERSION,
				},
				method,
			});
			const text = await response.text();
			if (response.status === TOO_MANY_REQUESTS && attempt < MAX_TRIES) {
				await sleep(RETRY_MS * attempt);
				continue;
			}
			if (!response.ok) {
				throw new Error(
					`Polar: ${method} ${path} answered ${response.status}: ${text.slice(0, 300)}`
				);
			}
			return text ? JSON.parse(text) : null;
		}
	}

	private async list<T>(
		path: string,
		item: z.ZodType<T>,
		query: Record<string, string>
	): Promise<T[]> {
		const page = await this.call(path, { query: { limit: "100", ...query } });
		return z.object({ items: z.array(item) }).parse(page).items;
	}

	/** The existing product of a plan, by its metadata. Only read. */
	async planProduct(planId: string): Promise<string> {
		const key = `plan:${planId}`;
		const found = await this.list("/v1/products/", IdSchema, {
			is_archived: "false",
			"metadata[alchemyKey]": key,
		});
		const [product] = found;
		if (!product || found.length > 1) {
			throw new Error(
				`${found.length} sandbox products have alchemyKey = ${key}, expected one`
			);
		}
		return product.id;
	}

	/** A fixed-price monthly product of this run. */
	async createProduct(name: string, cents: number): Promise<string> {
		const product = await this.call("/v1/products/", {
			body: {
				metadata: { [RUN_KEY]: RUN_TAG },
				name: `${name} (${RUN_TAG})`,
				prices: [
					{
						amount_type: "fixed",
						price_amount: cents,
						price_currency: "usd",
					},
				],
				recurring_interval: "month",
				visibility: "private",
			},
			method: "POST",
		});
		return IdSchema.parse(product).id;
	}

	async runProducts(): Promise<string[]> {
		const products = await this.list("/v1/products/", IdSchema, {
			is_archived: "false",
			[`metadata[${RUN_KEY}]`]: RUN_TAG,
		});
		return products.map(({ id }) => id);
	}

	async archiveProduct(id: string): Promise<void> {
		await this.call(`/v1/products/${id}`, {
			body: { is_archived: true },
			method: "PATCH",
		});
	}

	/** The run's webhook; the answer is its signing secret. */
	async createWebhook(url: string): Promise<string> {
		const endpoint = await this.call("/v1/webhooks/endpoints", {
			body: {
				api_version: API_VERSION,
				events: WEBHOOK_EVENTS,
				format: "raw",
				name: RUN_TAG,
				url,
			},
			method: "POST",
		});
		return z.object({ secret: z.string().min(1) }).parse(endpoint).secret;
	}

	async runWebhooks(): Promise<string[]> {
		const endpoints = await this.list(
			"/v1/webhooks/endpoints",
			EndpointSchema,
			{}
		);
		return endpoints.filter(({ name }) => name === RUN_TAG).map(({ id }) => id);
	}

	async deleteWebhook(id: string): Promise<void> {
		await this.call(`/v1/webhooks/endpoints/${id}`, { method: "DELETE" });
	}

	/** Polar sends an event once more. */
	async redeliver(eventId: string): Promise<void> {
		await this.call(`/v1/webhooks/events/${eventId}/redeliver`, {
			method: "POST",
		});
	}

	async checkout(id: string): Promise<Checkout> {
		return CheckoutSchema.parse(await this.call(`/v1/checkouts/${id}`));
	}

	/** The checkout whose page is open: its address ends with this secret. */
	async checkoutBySecret(clientSecret: string): Promise<Checkout> {
		const latest = await this.list("/v1/checkouts/", CheckoutSchema, {
			sorting: "-created_at",
		});
		const found = latest.find((item) => item.client_secret === clientSecret);
		if (!found) {
			throw new Error("the open checkout is not among Polar's latest 100");
		}
		return found;
	}

	/** Subscriptions whose metadata names this server. */
	subscriptions(serverId: string): Promise<Subscription[]> {
		return this.list("/v1/subscriptions/", SubscriptionSchema, {
			"metadata[serverId]": serverId,
		});
	}

	/** The one subscription that was paid for this server. */
	async subscription(serverId: string): Promise<Subscription> {
		const [subscription, ...more] = await this.subscriptions(serverId);
		if (!subscription || more.length > 0) {
			throw new Error(
				`server ${serverId} has ${subscription ? more.length + 1 : 0} Polar subscriptions, expected one`
			);
		}
		return subscription;
	}

	customerSubscriptions(customerId: string): Promise<Subscription[]> {
		return this.list("/v1/subscriptions/", SubscriptionSchema, {
			active: "true",
			customer_id: customerId,
		});
	}

	async endAtPeriodEnd(subscriptionId: string): Promise<void> {
		await this.call(`/v1/subscriptions/${subscriptionId}`, {
			body: { cancel_at_period_end: true },
			method: "PATCH",
		});
	}

	async revoke(subscriptionId: string): Promise<void> {
		await this.call(`/v1/subscriptions/${subscriptionId}`, {
			method: "DELETE",
		});
	}

	orders(subscriptionId: string): Promise<z.infer<typeof OrderSchema>[]> {
		return this.list("/v1/orders/", OrderSchema, {
			subscription_id: subscriptionId,
		});
	}

	refunds(subscriptionId: string): Promise<z.infer<typeof RefundSchema>[]> {
		return this.list("/v1/refunds/", RefundSchema, {
			subscription_id: subscriptionId,
		});
	}

	/** Customers whose address starts with `prefix`. */
	async customers(prefix: string): Promise<{ email: string; id: string }[]> {
		const found = await this.list("/v1/customers/", CustomerSchema, {
			query: prefix,
		});
		return found.flatMap(({ email, id }) =>
			email?.startsWith(prefix) ? [{ email, id }] : []
		);
	}

	async deleteCustomer(id: string): Promise<void> {
		await this.call(`/v1/customers/${id}`, { method: "DELETE" });
	}
}
