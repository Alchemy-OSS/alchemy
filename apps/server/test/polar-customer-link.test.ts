import { describe, expect, test } from "bun:test";

import { polarCustomerLinker as linker } from "../src/billing/polar-customer-link";
import type { PolarCustomerLinks } from "../src/billing/polar-shared-customer";

interface FakeCustomer {
	email: string;
	externalId: string | null;
	id: string;
}

function fakeCustomers(initial: FakeCustomer[] = []) {
	const rows = [...initial];
	const calls = { create: 0, getExternal: 0, update: 0 };
	const notFound = Object.assign(new Error("Not found"), {
		error: "ResourceNotFound",
		statusCode: 404,
	});
	const customers = {
		create: (req: { email: string; externalId?: string | null }) => {
			calls.create += 1;
			const row = {
				email: req.email,
				externalId: req.externalId ?? null,
				id: `c${rows.length + 1}`,
			};
			rows.push(row);
			return Promise.resolve(row);
		},
		get: (req: { id: string }) => {
			const row = rows.find((r) => r.id === req.id);
			return row ? Promise.resolve(row) : Promise.reject(notFound);
		},
		getExternal: (req: { externalId: string }) => {
			calls.getExternal += 1;
			const row = rows.find((r) => r.externalId === req.externalId);
			return row ? Promise.resolve(row) : Promise.reject(notFound);
		},
		list: (req: { email?: string }) =>
			Promise.resolve({
				result: { items: rows.filter((r) => r.email === req.email) },
			}),
		update: (req: { customerUpdate: { externalId: string }; id: string }) => {
			calls.update += 1;
			const row = rows.find((r) => r.id === req.id);
			if (row) {
				row.externalId = req.customerUpdate.externalId;
			}
			return Promise.resolve(row);
		},
	};
	return { calls, customers: customers as any, rows };
}

/** In-memory links (account id -> Polar customer id). */
function fakeLinks(initial: Record<string, string> = {}) {
	const rows = new Map(Object.entries(initial));
	const store: PolarCustomerLinks = {
		accountIdOf: (customerId) =>
			Promise.resolve(
				[...rows].find(([, id]) => id === customerId)?.[0] ?? null
			),
		customerIdOf: (accountId) => Promise.resolve(rows.get(accountId) ?? null),
		link: (accountId, customerId) => {
			rows.set(accountId, customerId);
			return Promise.resolve();
		},
		unlink: (accountId) => {
			rows.delete(accountId);
			return Promise.resolve();
		},
	};
	return { rows, store };
}

function polarCustomerLinker(
	customers: Parameters<typeof linker>[0],
	links = fakeLinks()
) {
	return linker(customers, () => links.store);
}

const user = {
	email: "a@example.com",
	emailVerified: true,
	id: "u1",
	name: "A",
};

describe("polarCustomerLinker", () => {
	test("creates the Polar customer when the account has none", async () => {
		const fake = fakeCustomers();
		await polarCustomerLinker(fake.customers)(user);
		expect(fake.rows).toEqual([
			{ email: "a@example.com", externalId: "u1", id: "c1" },
		]);
	});

	test("a customer with the same email and no account id is linked by its Polar id, never stamped (#89 M7)", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: null, id: "p1" },
		]);
		const links = fakeLinks();
		await polarCustomerLinker(fake.customers, links)(user);
		expect(fake.rows[0]?.externalId).toBeNull();
		expect(fake.calls.create + fake.calls.update).toBe(0);
		expect(links.rows.get("u1")).toBe("p1");
	});

	test("never links by an email the account has not verified", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: null, id: "p1" },
		]);
		await polarCustomerLinker(fake.customers)({
			...user,
			emailVerified: false,
		});
		expect(fake.rows[0]?.externalId).toBeNull();
		expect(fake.calls.create + fake.calls.update).toBe(0);
	});

	test("an email that is already a customer of another product pays through that customer (#53)", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: "other-product-account", id: "p1" },
		]);
		const links = fakeLinks();
		await polarCustomerLinker(fake.customers, links)(user);
		// The other product keeps its customer; the account uses it by Polar id.
		expect(fake.rows[0]?.externalId).toBe("other-product-account");
		expect(fake.calls.create + fake.calls.update).toBe(0);
		expect(links.rows.get("u1")).toBe("p1");
	});

	test("never shares another product's customer by an unverified email", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: "other-product-account", id: "p1" },
		]);
		const links = fakeLinks();
		await polarCustomerLinker(
			fake.customers,
			links
		)({
			...user,
			emailVerified: false,
		});
		expect(links.rows.size).toBe(0);
		expect(fake.calls.create + fake.calls.update).toBe(0);
	});

	test("a shared customer stays linked while the email still matches it", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: "other-product-account", id: "p1" },
		]);
		const links = fakeLinks({ u1: "p1" });
		await polarCustomerLinker(fake.customers, links)(user);
		expect(links.rows.get("u1")).toBe("p1");
		expect(fake.calls.create + fake.calls.update).toBe(0);
	});

	test("a changed email keeps the shared customer its subscriptions sit on (#89 M6)", async () => {
		const fake = fakeCustomers([
			{
				email: "old@example.com",
				externalId: "other-product-account",
				id: "p1",
			},
		]);
		const links = fakeLinks({ u1: "p1" });
		await polarCustomerLinker(fake.customers, links)(user);
		expect(links.rows.get("u1")).toBe("p1");
		expect(fake.calls.create + fake.calls.update).toBe(0);
	});

	test("a shared customer that is gone is unlinked and replaced by the account's own", async () => {
		const fake = fakeCustomers();
		const links = fakeLinks({ u1: "p-gone" });
		await polarCustomerLinker(fake.customers, links)(user);
		expect(links.rows.size).toBe(0);
		expect(fake.rows[0]).toEqual({
			email: "a@example.com",
			externalId: "u1",
			id: "c1",
		});
	});

	test("an account that already has a customer is left alone, then cached", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: "u1", id: "p1" },
		]);
		const ensure = polarCustomerLinker(fake.customers);
		await ensure(user);
		await ensure(user);
		expect(fake.calls.getExternal).toBe(1);
		expect(fake.calls.create + fake.calls.update).toBe(0);
	});

	test("a Polar outage is logged, not thrown, and tried again next time", async () => {
		const fake = fakeCustomers();
		let fail = true;
		const { getExternal } = fake.customers;
		fake.customers.getExternal = (req: { externalId: string }) =>
			fail ? Promise.reject(new Error("timeout")) : getExternal(req);
		const ensure = polarCustomerLinker(fake.customers);
		await ensure(user);
		expect(fake.rows).toHaveLength(0);
		fail = false;
		await ensure(user);
		expect(fake.rows).toHaveLength(1);
	});
});
