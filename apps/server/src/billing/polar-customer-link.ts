import {
	ALCHEMY_CUSTOMER_METADATA,
	isAlchemyCustomer,
	type PolarClient,
} from "@alchemy/auth/lib/payments";

import { createLogger, errorMessage } from "../lib/logger";
import { findSessionUser } from "../services/users";
import { alchemyRunsOn } from "./polar-customer-holdings";
import { isNotFound, type PolarCustomer } from "./polar-own-customer";
import {
	alchemyProductIds,
	type PolarCustomerLinks,
	polarCustomerLinks,
} from "./polar-shared-customer";

const log = createLogger("billing");

export interface PolarCustomerUser {
	email: string;
	emailVerified?: boolean;
	id: string;
	name?: string | null;
}

type PolarCustomers = Pick<
	PolarClient["customers"],
	"create" | "get" | "getExternal" | "list" | "update"
>;

/** Whether an Alchemy subscription still runs on this Polar customer. */
type RunsOn = (customerId: string) => Promise<boolean>;

/** The Polar customer with this id, or null when it is gone (deleted). */
async function findCustomer(
	customers: PolarCustomers,
	id: string
): Promise<PolarCustomer | null> {
	try {
		const customer = await customers.get({ id });
		return customer.deletedAt ? null : customer;
	} catch (error) {
		if (isNotFound(error)) {
			return null;
		}
		throw error;
	}
}

/**
 * Writes the account id onto a customer Alchemy created that still lacks it
 * (the sign-up was cut off in between). Any other customer stays as it is.
 */
async function nameOwnCustomer(
	customers: Pick<PolarCustomers, "update">,
	customer: PolarCustomer,
	userId: string
): Promise<boolean> {
	if (customer.externalId || !isAlchemyCustomer(customer)) {
		return false;
	}
	await customers.update({
		customerUpdate: { externalId: userId },
		id: customer.id,
	});
	log.info("polar customer of a sign-up named", { userId });
	return true;
}

function sameEmail(a: string | null | undefined, b: string): boolean {
	return a?.toLowerCase() === b.toLowerCase();
}

/**
 * The Billing card and portal (`/api/auth/customer/*`) find the Polar
 * customer by the account id. Sign-up creates it, but accounts made before
 * billing moved to Polar production have none there, so Polar answers
 * "Not found" and the card shows an error. This creates one, the same way
 * sign-up does, or, when a customer with the account's verified email
 * already exists (another A Major product's, #53, or one made outside any
 * account), links the account to it: the account pays through it by its
 * Polar id (`links`, see `./polar-shared-customer`), and its external id is
 * never changed (#89 M7). Only a customer Alchemy created gets the account
 * id when it lacks it.
 * Each account is checked once per process and email; a failure is logged
 * and the request goes on unchanged.
 */
export function polarCustomerLinker(
	customers: PolarCustomers,
	links: () => PolarCustomerLinks = polarCustomerLinks,
	runsOn: RunsOn = () => Promise.resolve(true)
) {
	/** Checked accounts, with the email they had. */
	const linked = new Map<string, string>();
	const running = new Map<string, Promise<void>>();

	/**
	 * A customer pays for one account. Another account linked to it (its
	 * email has changed since) gives it up once nothing of it runs there.
	 */
	async function releaseFrom(
		store: PolarCustomerLinks,
		customerId: string,
		userId: string
	): Promise<void> {
		const holder = await store.accountIdOf(customerId);
		if (!holder || holder === userId) {
			return;
		}
		if (await runsOn(customerId)) {
			throw new Error("Polar customer still pays for another account");
		}
		await store.unlink(holder);
		linked.delete(holder);
		log.info("shared polar customer released", { userId: holder });
	}

	/**
	 * Whether the account keeps paying through the customer it is linked to.
	 * #89 M6: the link holds while the email matches, and after an email
	 * change while the account's subscriptions run on it. A customer that is
	 * gone, or that has another email and nothing of Alchemy, is unlinked.
	 */
	async function keepsShared(
		store: PolarCustomerLinks,
		user: PolarCustomerUser
	): Promise<boolean> {
		const shared = await store.customerIdOf(user.id);
		if (!shared) {
			return false;
		}
		const customer = await findCustomer(customers, shared);
		if (customer && (await nameOwnCustomer(customers, customer, user.id))) {
			await store.unlink(user.id);
			return true;
		}
		if (
			customer &&
			(sameEmail(customer.email, user.email) || (await runsOn(shared)))
		) {
			return true;
		}
		await store.unlink(user.id);
		log.info("shared polar customer unlinked from account", {
			userId: user.id,
		});
		return false;
	}

	async function link(user: PolarCustomerUser): Promise<void> {
		try {
			await customers.getExternal({ externalId: user.id });
			return;
		} catch (error) {
			if (!isNotFound(error)) {
				throw error;
			}
		}
		const store = links();
		if (await keepsShared(store, user)) {
			return;
		}
		const { result } = await customers.list({ email: user.email });
		const [existing] = result.items;
		if (!existing) {
			await customers.create({
				email: user.email,
				externalId: user.id,
				metadata: { ...ALCHEMY_CUSTOMER_METADATA },
				name: user.name ?? undefined,
			});
			log.info("polar customer created for account", { userId: user.id });
			return;
		}
		if (!user.emailVerified) {
			// An unconfirmed address proves nothing about who paid with it.
			throw new Error("Polar customer found, but the email is not verified");
		}
		await releaseFrom(store, existing.id, user.id);
		if (await nameOwnCustomer(customers, existing, user.id)) {
			return;
		}
		// Never move a customer between accounts, and never stamp Alchemy's
		// account id onto a customer Alchemy did not create (#89 M7): deleting
		// the account deletes the customer found by that id, with another
		// product's subscriptions. The verified email shows it is the same
		// person, so this account pays through the customer by its Polar id.
		await store.link(user.id, existing.id);
		log.info("shared polar customer linked to account", {
			userId: user.id,
		});
	}

	return async function ensure(user: PolarCustomerUser): Promise<void> {
		if (linked.get(user.id) === user.email) {
			return;
		}
		let pending = running.get(user.id);
		if (!pending) {
			pending = link(user)
				.then(() => {
					linked.set(user.id, user.email);
				})
				.finally(() => running.delete(user.id));
			running.set(user.id, pending);
		}
		try {
			await pending;
		} catch (error) {
			log.warn("polar customer link failed", {
				error: errorMessage(error),
				userId: user.id,
			});
		}
	};
}

type EnsurePolarCustomer = ReturnType<typeof polarCustomerLinker>;

const linkers = new WeakMap<object, EnsurePolarCustomer>();

/** The linker of this Polar client; every caller shares one, with its cache. */
export function polarCustomerLinkerFor(
	polar: Pick<PolarClient, "customers" | "subscriptions">,
	products: Record<string, string>
): EnsurePolarCustomer {
	const known = linkers.get(polar);
	if (known) {
		return known;
	}
	const productIds = alchemyProductIds(products);
	const ensure = polarCustomerLinker(
		polar.customers,
		polarCustomerLinks,
		(customerId) => alchemyRunsOn(polar, customerId, productIds)
	);
	linkers.set(polar, ensure);
	return ensure;
}

/**
 * Runs before a checkout names its customer (`installCheckoutPreparation`),
 * so an account that has never opened its Billing card is linked too.
 */
export function linkBeforeCheckout(
	polar: Pick<PolarClient, "customers" | "subscriptions">,
	products: Record<string, string>
) {
	const ensure = polarCustomerLinkerFor(polar, products);
	return async (accountId: string): Promise<void> => {
		const user = await findSessionUser(accountId);
		if (user?.email) {
			await ensure(user);
		}
	};
}
