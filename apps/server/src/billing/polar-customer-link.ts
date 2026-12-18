import type { PolarClient } from "@alchemy/auth/lib/payments";

import { createLogger, errorMessage } from "../lib/logger";
import {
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
	"create" | "get" | "getExternal" | "list"
>;

function isNotFound(error: unknown): boolean {
	if (!error || typeof error !== "object") {
		return false;
	}
	const { statusCode, error: code } = error as {
		error?: unknown;
		statusCode?: unknown;
	};
	return statusCode === 404 || code === "ResourceNotFound";
}

/** Whether the Polar customer with this id still exists (not deleted). */
async function customerExists(
	customers: PolarCustomers,
	id: string
): Promise<boolean> {
	try {
		const customer = await customers.get({ id });
		return !(customer as { deletedAt?: unknown }).deletedAt;
	} catch (error) {
		if (isNotFound(error)) {
			return false;
		}
		throw error;
	}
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
 * never changed (#89 M7).
 * Each account is checked once per process; a failure is logged and the
 * request goes on unchanged.
 */
export function polarCustomerLinker(
	customers: PolarCustomers,
	links: () => PolarCustomerLinks = polarCustomerLinks
) {
	const linked = new Set<string>();
	const running = new Map<string, Promise<void>>();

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
		const shared = await store.customerIdOf(user.id);
		if (shared) {
			// #89 M6: the link holds while its customer exists, also after an
			// email change: the account's subscriptions and renewals stay on
			// it. Only a customer that is gone is unlinked.
			if (await customerExists(customers, shared)) {
				return;
			}
			await store.unlink(user.id);
			log.info("shared polar customer unlinked from account", {
				userId: user.id,
			});
		}
		const { result } = await customers.list({ email: user.email });
		const [existing] = result.items;
		if (!existing) {
			await customers.create({
				email: user.email,
				externalId: user.id,
				name: user.name ?? undefined,
			});
			log.info("polar customer created for account", { userId: user.id });
			return;
		}
		if (!user.emailVerified) {
			// An unconfirmed address proves nothing about who paid with it.
			throw new Error("Polar customer found, but the email is not verified");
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
		if (linked.has(user.id)) {
			return;
		}
		let pending = running.get(user.id);
		if (!pending) {
			pending = link(user)
				.then(() => {
					linked.add(user.id);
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
