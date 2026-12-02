/**
 * The one place where the databases add-ons meet billing.
 *
 * Paying for an add-on goes through the `AddonPayment` port of the add-ons
 * catalog (with the plan, or from the wallet). That port is not on this
 * branch yet, so the default here is "not connected": nothing is charged,
 * and because of that the service only lets a database be created on a
 * simulated preview. To put the add-on on sale, call
 * {@link connectDatabasesBilling} once at boot with an adapter over
 * `AddonPayment`; no other file needs to change.
 */
export interface DatabasesBillingChange {
	/** Catalog id: `database-mysql`, `database-postgres` or `database-redis`. */
	addonId: string;
	serverId: string;
	/** Who made the change (null: the system). */
	userId: string | null;
}

export interface DatabasesBilling {
	/** False until an `AddonPayment` adapter is connected. */
	readonly connected: boolean;
	/**
	 * The last database of an engine was deleted: stop charging the add-on.
	 * Never throws for a server that is not charged.
	 */
	engineOff: (change: DatabasesBillingChange) => Promise<void>;
	/**
	 * The first database of an engine is about to be created: start charging
	 * the add-on. Throws (an `ApiHttpError`) when the payment is refused, and
	 * then nothing is created.
	 */
	engineOn: (change: DatabasesBillingChange) => Promise<void>;
}

/** The default: no payment port, nothing charged, creation only on previews. */
export const DATABASES_BILLING_NOT_CONNECTED: DatabasesBilling = {
	connected: false,
	engineOff: () => Promise.resolve(),
	engineOn: () => Promise.resolve(),
};

let current: DatabasesBilling = DATABASES_BILLING_NOT_CONNECTED;

/** The billing the databases service uses right now. */
export function databasesBilling(): DatabasesBilling {
	return current;
}

/** Connect (or, with no argument, disconnect) the payment port. */
export function connectDatabasesBilling(
	billing: DatabasesBilling = DATABASES_BILLING_NOT_CONNECTED
): void {
	current = billing;
}
