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
	"create" | "getExternal" | "list" | "update"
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

/**
 * The Billing card and portal (`/api/auth/customer/*`) find the Polar
 * customer by the account id. Sign-up creates it, but accounts made before
 * billing moved to Polar production have none there, so Polar answers
 * "Not found" and the card shows an error. This links an existing Polar
 * customer with the account's verified email (when it has no account id yet),
 * or creates one, the same way sign-up does. A customer whose account id
 * belongs to another A Major product (#53) is never moved: the account pays
 * through it by its Polar id instead (`links`, see `./polar-shared-customer`).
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
		const { result } = await customers.list({ email: user.email });
		const [existing] = result.items;
		if (shared) {
			if (existing?.id === shared) {
				return;
			}
			// The account's email changed, or the customer is gone.
			await store.unlink(user.id);
			log.info("shared polar customer unlinked from account", {
				userId: user.id,
			});
		}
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
		if (existing.externalId && existing.externalId !== user.id) {
			// Another product's account id owns it: never move a customer
			// between accounts. The verified email shows it is the same person,
			// so this account pays through the customer by its Polar id.
			await store.link(user.id, existing.id);
			log.info("shared polar customer linked to account", {
				userId: user.id,
			});
			return;
		}
		await customers.update({
			customerUpdate: { externalId: user.id },
			id: existing.id,
		});
		log.info("polar customer linked to account", { userId: user.id });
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
