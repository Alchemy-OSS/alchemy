import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";

/**
 * #53: an Alchemy account whose verified email already belongs to another
 * A Major product's Polar customer. Alchemy shares its Polar organization
 * with those products, and Polar keeps one customer per email there, with one
 * external (account) id that the other product owns. Such an account pays
 * through that customer by its Polar id: checkouts, meter events, the Billing
 * card and the portal name the customer id, and webhooks of the customer are
 * read as the account's (`withSharedCustomers`). Every other account keeps
 * using its own id as the Polar external id.
 *
 * The links live in Mongo (`PolarCustomerLink`); the server installs that
 * store at boot (`installPolarCustomerLinks`). Without it (unit tests) no account
 * is linked and everything uses the external id as before.
 */
export interface PolarCustomerLinks {
	/** The account a linked Polar customer pays for, or null. */
	accountIdOf: (customerId: string) => Promise<string | null>;
	/** The Polar customer a linked account pays through, or null. */
	customerIdOf: (accountId: string) => Promise<string | null>;
	link: (accountId: string, customerId: string) => Promise<void>;
	unlink: (accountId: string) => Promise<void>;
}

export const NO_POLAR_CUSTOMER_LINKS: PolarCustomerLinks = {
	accountIdOf: () => Promise.resolve(null),
	customerIdOf: () => Promise.resolve(null),
	link: () => Promise.resolve(),
	unlink: () => Promise.resolve(),
};

export const mongoPolarCustomerLinks: PolarCustomerLinks = {
	async accountIdOf(customerId) {
		const row = await PolarCustomerLink.findOne({ customerId }).lean().exec();
		return row?.accountId ?? null;
	},
	async customerIdOf(accountId) {
		const row = await PolarCustomerLink.findOne({ accountId }).lean().exec();
		return row?.customerId ?? null;
	},
	async link(accountId, customerId) {
		await PolarCustomerLink.updateOne(
			{ accountId },
			{ $set: { customerId }, $setOnInsert: { createdAt: new Date() } },
			{ upsert: true }
		).exec();
	},
	async unlink(accountId) {
		await PolarCustomerLink.deleteOne({ accountId }).exec();
	},
};

let active: PolarCustomerLinks = NO_POLAR_CUSTOMER_LINKS;

/** Install the link store (Mongo at boot; a fake in tests). */
export function installPolarCustomerLinks(store: PolarCustomerLinks): void {
	active = store;
}

/** The installed link store. */
export function polarCustomerLinks(): PolarCustomerLinks {
	return active;
}

type CheckoutPreparation = (accountId: string) => Promise<void>;

const NO_CHECKOUT_PREPARATION: CheckoutPreparation = () => Promise.resolve();

let prepareCheckout = NO_CHECKOUT_PREPARATION;

/**
 * Install what settles an account's Polar customer before a checkout names
 * it (`linkBeforeCheckout`); without an argument, nothing runs before one.
 */
export function installCheckoutPreparation(
	prepare: CheckoutPreparation = NO_CHECKOUT_PREPARATION
): void {
	prepareCheckout = prepare;
}

export interface PolarCheckoutUser {
	email: string;
	id: string;
	name?: string | null;
}

/** How a checkout names its customer. */
export type PolarCheckoutCustomer =
	| { customerId: string }
	| {
			customerEmail: string;
			customerName?: string;
			externalCustomerId: string;
	  };

/**
 * The checkout fields that name the paying account's Polar customer: the
 * linked customer's id, or the account id as external id (Polar creates or
 * finds the customer with that id and email).
 */
export async function checkoutCustomer(
	user: PolarCheckoutUser
): Promise<PolarCheckoutCustomer> {
	await prepareCheckout(user.id);
	const customerId = await active.customerIdOf(user.id);
	if (customerId) {
		return { customerId };
	}
	return {
		customerEmail: user.email,
		externalCustomerId: user.id,
		...(user.name ? { customerName: user.name } : {}),
	};
}

/**
 * Meter events for `events.ingest`: an event of a linked account names its
 * Polar customer by id instead of the account id.
 */
export async function forPolarCustomers<T extends object>(
	events: readonly T[]
): Promise<T[]> {
	const ids = new Map<string, string | null>();
	const out: T[] = [];
	for (const event of events) {
		const { externalCustomerId: account, ...rest } = event as T & {
			externalCustomerId?: unknown;
		};
		if (typeof account === "string" && !ids.has(account)) {
			ids.set(account, await active.customerIdOf(account));
		}
		const customerId = typeof account === "string" ? ids.get(account) : null;
		out.push(customerId ? ({ ...rest, customerId } as T) : event);
	}
	return out;
}

type Ingest = Parameters<PolarClient["events"]["ingest"]>;

/**
 * The Polar client with `events.ingest` passing every batch through
 * `forPolarCustomers`, so each meter (usage, add-ons, minimums, credits)
 * bills a linked account's shared customer.
 */
export function withSharedCustomerEvents<
	T extends { events: Pick<PolarClient["events"], "ingest"> },
>(client: T): T {
	const { events } = client;
	const ingest = events.ingest.bind(events);
	events.ingest = async (...[request, options]: Ingest) =>
		await ingest(
			{ ...request, events: await forPolarCustomers(request.events) },
			options
		);
	return client;
}

interface CustomerPayloadData {
	customer?: { externalId?: string | null } | null;
	customerId?: string | null;
}

/**
 * A webhook payload of a linked customer, with the customer's external id
 * read as the linked account's id (copies; the payload is not changed).
 */
export async function asLinkedAccount<T>(payload: T): Promise<T> {
	const data = (payload as { data?: CustomerPayloadData } | null)?.data;
	const customerId = data?.customerId;
	if (!(data && typeof customerId === "string")) {
		return payload;
	}
	const accountId = await active.accountIdOf(customerId);
	if (!accountId || data.customer?.externalId === accountId) {
		return payload;
	}
	return {
		...payload,
		data: {
			...data,
			customer: { ...(data.customer ?? {}), externalId: accountId },
		},
	};
}

/**
 * Every webhook handler sees a linked customer's events as the linked
 * account's (`asLinkedAccount`), so payment binding, transfers and unpaid
 * invoices match them to the account like any other.
 */
export function withSharedCustomers(
	handlers: PolarWebhookHandlers
): PolarWebhookHandlers {
	const wrapped: Record<string, unknown> = {};
	for (const [name, handler] of Object.entries(handlers)) {
		wrapped[name] =
			typeof handler === "function"
				? async (payload: unknown) =>
						await (handler as (p: unknown) => unknown)(
							await asLinkedAccount(payload)
						)
				: handler;
	}
	return wrapped as PolarWebhookHandlers;
}

type CustomerState = Awaited<ReturnType<PolarClient["customers"]["getState"]>>;

/** Alchemy's own Polar products: every product id in `POLAR_PRODUCTS`. */
export function alchemyProductIds(
	products: Record<string, string>
): ReadonlySet<string> {
	return new Set(Object.values(products).filter(Boolean));
}

/**
 * The Billing card's customer state of a linked account: the shared
 * customer's state with only what Alchemy sold (#89). A subscription counts
 * when its product is one of Alchemy's (`productIds`), never by its
 * metadata, which the other product can set too; a meter only when one of
 * those subscriptions bills it. The only benefits Alchemy grants are the
 * credits of a pack, which the wallet shows, so no benefit grant of a shared
 * customer is shown here.
 */
export async function linkedCustomerState(
	polar: Pick<PolarClient, "customers">,
	customerId: string,
	productIds: ReadonlySet<string>
): Promise<CustomerState> {
	const state = await polar.customers.getState({ id: customerId });
	const activeSubscriptions = state.activeSubscriptions.filter((sub) =>
		productIds.has(sub.productId)
	);
	const meterIds = new Set(
		activeSubscriptions.flatMap((sub) =>
			(sub.meters ?? []).map((meter) => meter.meterId)
		)
	);
	return {
		...state,
		activeMeters: state.activeMeters.filter((meter) =>
			meterIds.has(meter.meterId)
		),
		activeSubscriptions,
		grantedBenefits: [],
	};
}

/** A customer portal link for a linked account. */
export async function linkedCustomerPortalUrl(
	polar: Pick<PolarClient, "customerSessions">,
	customerId: string
): Promise<string> {
	const session = await polar.customerSessions.create({ customerId });
	return session.customerPortalUrl;
}
