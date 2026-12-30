import {
	isAlchemyCustomer,
	type PolarClient,
} from "@alchemy/auth/lib/payments";

/**
 * The Polar customer Alchemy made for an account (#89 M7). Alchemy shares
 * its Polar organization with other A Major products (#53), so only a
 * customer Alchemy created is deleted with its account, by its Polar id.
 */

type PolarCustomers = PolarClient["customers"];
export type PolarCustomer = Awaited<ReturnType<PolarCustomers["get"]>>;

/** Sign-up creates the Polar customer within seconds of the account. */
export const SIGN_UP_WINDOW_MS = 60_000;

/** The account whose customer is looked for. */
export interface CustomerAccount {
	createdAt?: Date | null;
	email: string | null;
	id: string;
}

/** Whether Polar answered that there is no such customer. */
export function isNotFound(error: unknown): boolean {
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
 * Whether the customer was made with the account: within a minute of it, on
 * either side. Sign-ups from before 30 December 2026 left no other mark.
 */
function madeAtSignUp(
	customer: Pick<PolarCustomer, "createdAt">,
	account: CustomerAccount
): boolean {
	return (
		account.createdAt instanceof Date &&
		Math.abs(customer.createdAt.getTime() - account.createdAt.getTime()) <=
			SIGN_UP_WINDOW_MS
	);
}

/**
 * The customer that carries the account id, or the one sign-up made for the
 * account's email that never got it. Null when there is none; a customer
 * shared with another product is not found here.
 */
export async function customerOfAccount(
	customers: Pick<PolarCustomers, "getExternal" | "list">,
	account: CustomerAccount
): Promise<PolarCustomer | null> {
	try {
		return await customers.getExternal({ externalId: account.id });
	} catch (error) {
		if (!isNotFound(error)) {
			throw error;
		}
	}
	if (!account.email) {
		return null;
	}
	const { result } = await customers.list({ email: account.email });
	return (
		result.items.find(
			(customer) =>
				!customer.externalId &&
				(isAlchemyCustomer(customer) || madeAtSignUp(customer, account))
		) ?? null
	);
}

/**
 * Whether Alchemy created the account's customer. Since 30 December 2026 its
 * metadata says so. One without that is Alchemy's when it is not older than
 * the account: a customer from before the account was made by another product
 * and got the account id later.
 */
export function createdForAccount(
	customer: Pick<PolarCustomer, "createdAt" | "metadata">,
	account: CustomerAccount
): boolean {
	if (isAlchemyCustomer(customer)) {
		return true;
	}
	return (
		account.createdAt instanceof Date &&
		customer.createdAt.getTime() >=
			account.createdAt.getTime() - SIGN_UP_WINDOW_MS
	);
}

/** Delete and anonymize one customer; one that is gone already is fine. */
export async function deleteCustomer(
	customers: Pick<PolarCustomers, "delete">,
	id: string
): Promise<void> {
	try {
		await customers.delete({ anonymize: true, id });
	} catch (error) {
		if (!isNotFound(error)) {
			throw error;
		}
	}
}
