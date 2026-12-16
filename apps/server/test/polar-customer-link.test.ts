import { describe, expect, test } from "bun:test";

import { polarCustomerLinker } from "../src/billing/polar-customer-link";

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

	test("links a customer with the same email and no account id", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: null, id: "p1" },
		]);
		await polarCustomerLinker(fake.customers)(user);
		expect(fake.rows[0]?.externalId).toBe("u1");
		expect(fake.calls.create).toBe(0);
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

	test("never takes a customer that belongs to another account", async () => {
		const fake = fakeCustomers([
			{ email: "a@example.com", externalId: "u9", id: "p1" },
		]);
		await polarCustomerLinker(fake.customers)(user);
		expect(fake.rows[0]?.externalId).toBe("u9");
		expect(fake.calls.create + fake.calls.update).toBe(0);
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
