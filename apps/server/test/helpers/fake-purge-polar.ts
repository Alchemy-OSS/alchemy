import type { PolarClient } from "@alchemy/auth/lib/payments";

interface FakeCustomer {
	createdAt: Date;
	email: string;
	externalId: string | null;
	id: string;
	metadata?: Record<string, unknown>;
}

export interface FakeSubscription {
	id: string;
	metadata: Record<string, unknown>;
	productId: string;
	status: string;
}

/**
 * The Polar calls an account purge makes. `deleted` holds the ids of the
 * customers it asked to delete; `answers.delete` is the status they get.
 */
export function fakePurgePolar(
	customers: FakeCustomer[],
	subscriptions: FakeSubscription[] = [],
	orderedProducts: string[] = []
) {
	const answers = { delete: 200 };
	const deleted: string[] = [];
	const revoked: string[] = [];
	const polar = {
		customers: {
			delete: ({ anonymize, id }: { anonymize?: boolean; id: string }) => {
				deleted.push(anonymize ? id : `${id} (not anonymized)`);
				return answers.delete === 200
					? Promise.resolve()
					: Promise.reject(
							Object.assign(new Error("polar"), {
								statusCode: answers.delete,
							})
						);
			},
			getExternal: ({ externalId }: { externalId: string }) => {
				const row = customers.find((each) => each.externalId === externalId);
				return row
					? Promise.resolve(row)
					: Promise.reject(
							Object.assign(new Error("Not found"), { statusCode: 404 })
						);
			},
			list: ({ email }: { email: string }) =>
				Promise.resolve({
					result: { items: customers.filter((each) => each.email === email) },
				}),
		},
		orders: {
			list: () =>
				Promise.resolve([
					{
						result: {
							items: orderedProducts.map((productId) => ({ productId })),
						},
					},
				]),
		},
		subscriptions: {
			list: () => Promise.resolve([{ result: { items: subscriptions } }]),
			revoke: ({ id }: { id: string }) => {
				revoked.push(id);
				return Promise.resolve();
			},
		},
	} as unknown as PolarClient;
	return { answers, deleted, polar, revoked };
}
