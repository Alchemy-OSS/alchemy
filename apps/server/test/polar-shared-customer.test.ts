import { afterEach, describe, expect, test } from "bun:test";
import {
	ALCHEMY_CUSTOMER_METADATA,
	keepOwnedExternalIds,
} from "@alchemy/auth/lib/payments";
import { Hono } from "hono";

import {
	checkoutCustomer,
	installCheckoutPreparation,
	installPolarCustomerLinks,
	NO_POLAR_CUSTOMER_LINKS,
	type PolarCustomerLinks,
	withSharedCustomerEvents,
	withSharedCustomers,
} from "../src/billing/polar-shared-customer";
import { sharedCustomerAnswer } from "../src/billing/shared-customer-routes";

/** #53: account "u1" pays through Polar customer "p1", owned by another product. */
const links: PolarCustomerLinks = {
	accountIdOf: (customerId) =>
		Promise.resolve(customerId === "p1" ? "u1" : null),
	customerIdOf: (accountId) =>
		Promise.resolve(accountId === "u1" ? "p1" : null),
	link: () => Promise.resolve(),
	unlink: () => Promise.resolve(),
};

afterEach(() => {
	installPolarCustomerLinks(NO_POLAR_CUSTOMER_LINKS);
	installCheckoutPreparation();
});

describe("an email that is already a customer of another product (#53)", () => {
	test("checkouts name the shared customer by its Polar id", async () => {
		installPolarCustomerLinks(links);
		expect(
			await checkoutCustomer({ email: "a@example.com", id: "u1", name: "A" })
		).toEqual({ customerId: "p1" });
	});

	test("a checkout settles the account's customer before it names one (#89 M7)", async () => {
		const settled: string[] = [];
		installCheckoutPreparation((accountId) => {
			settled.push(accountId);
			installPolarCustomerLinks(links);
			return Promise.resolve();
		});
		expect(
			await checkoutCustomer({ email: "a@example.com", id: "u1" })
		).toEqual({ customerId: "p1" });
		expect(settled).toEqual(["u1"]);
	});

	test("other accounts keep checking out with their own id and email", async () => {
		installPolarCustomerLinks(links);
		expect(
			await checkoutCustomer({ email: "b@example.com", id: "u2", name: "B" })
		).toEqual({
			customerEmail: "b@example.com",
			customerName: "B",
			externalCustomerId: "u2",
		});
	});

	test("meter events of a linked account name its customer id", async () => {
		installPolarCustomerLinks(links);
		const sent: unknown[] = [];
		const polar = withSharedCustomerEvents({
			events: {
				ingest: (req: { events: unknown[] }) => {
					sent.push(...req.events);
					return Promise.resolve({ inserted: req.events.length });
				},
			},
		} as never) as { events: { ingest: (r: unknown) => Promise<unknown> } };
		await polar.events.ingest({
			events: [
				{ externalCustomerId: "u1", externalId: "e1", name: "usage" },
				{ externalCustomerId: "u2", externalId: "e2", name: "usage" },
				{ customerId: "p9", externalId: "e3", name: "usage" },
			],
		});
		expect(sent).toEqual([
			{ customerId: "p1", externalId: "e1", name: "usage" },
			{ externalCustomerId: "u2", externalId: "e2", name: "usage" },
			{ customerId: "p9", externalId: "e3", name: "usage" },
		]);
	});

	test("webhooks of the shared customer read as the linked account's", async () => {
		installPolarCustomerLinks(links);
		const seen: unknown[] = [];
		const handlers = withSharedCustomers({
			onOrderPaid: (payload) => {
				seen.push(payload.data.customer?.externalId);
				return Promise.resolve();
			},
		});
		const order = (customerId: string, externalId: string) =>
			({
				data: { customer: { externalId }, customerId },
				type: "order.paid",
			}) as unknown as Parameters<NonNullable<typeof handlers.onOrderPaid>>[0];
		await handlers.onOrderPaid?.(order("p1", "other-product-account"));
		await handlers.onOrderPaid?.(order("p2", "u2"));
		expect(seen).toEqual(["u1", "u2"]);
	});

	test("the Billing card reads the shared customer, with Alchemy's products only (#89 L3)", async () => {
		installPolarCustomerLinks(links);
		const calls: string[] = [];
		const polar = {
			customerSessions: {
				create: (req: { customerId: string }) => {
					calls.push(`session:${req.customerId}`);
					return Promise.resolve({
						customerPortalUrl: "https://polar.example/portal",
					});
				},
			},
			customers: {
				getState: (req: { id: string }) => {
					calls.push(`state:${req.id}`);
					return Promise.resolve({
						activeMeters: [
							{ id: "m1", meterId: "meter_alchemy" },
							{ id: "m2", meterId: "meter_other" },
						],
						activeSubscriptions: [
							{
								id: "s1",
								metadata: { serverId: "srv1" },
								meters: [{ meterId: "meter_alchemy" }],
								productId: "prod_ember",
							},
							// The other product's, even with an Alchemy-like metadata key.
							{
								id: "s2",
								metadata: { serverId: "srv2" },
								meters: [{ meterId: "meter_other" }],
								productId: "prod_other",
							},
						],
						grantedBenefits: [{ benefitId: "benefit_other", id: "g1" }],
						id: req.id,
					});
				},
			},
		};
		const app = new Hono().all(
			"/api/auth/customer/*",
			async (c) =>
				(await sharedCustomerAnswer(
					c,
					{
						billing: { polar: polar as never },
						config: { polarProducts: { ember: "prod_ember" } },
					},
					c.req.query("as") ?? "u1"
				)) ?? c.text("plugin", 418)
		);
		const state = await app.request("/api/auth/customer/state");
		expect(state.status).toBe(200);
		const body = (await state.json()) as {
			activeMeters: { id: string }[];
			activeSubscriptions: { id: string }[];
			grantedBenefits: unknown[];
		};
		expect(body.activeSubscriptions.map((sub) => sub.id)).toEqual(["s1"]);
		expect(body.activeMeters.map((meter) => meter.id)).toEqual(["m1"]);
		expect(body.grantedBenefits).toEqual([]);
		const portal = await app.request("/api/auth/customer/portal", {
			body: JSON.stringify({ redirect: false }),
			headers: { "content-type": "application/json" },
			method: "POST",
		});
		expect(await portal.json()).toEqual({
			redirect: false,
			url: "https://polar.example/portal",
		});
		expect((await app.request("/api/auth/customer/orders/list")).status).toBe(
			418
		);
		expect((await app.request("/api/auth/customer/state?as=u2")).status).toBe(
			418
		);
		expect(calls).toEqual(["state:p1", "session:p1"]);
	});

	test("sign-up never changes the account id of an existing customer (#53, #89 M7)", async () => {
		const rows = [
			{ externalId: "other-product-account", id: "p1" },
			{ externalId: null as string | null, id: "p2" },
		];
		const client = keepOwnedExternalIds({
			customers: {
				create: () => Promise.reject(new Error("not called")),
				get: (req: { id: string }) =>
					Promise.resolve(rows.find((row) => row.id === req.id)),
				update: (req: {
					customerUpdate: { externalId?: string };
					id: string;
				}) => {
					const row = rows.find((r) => r.id === req.id);
					if (row && req.customerUpdate.externalId) {
						row.externalId = req.customerUpdate.externalId;
					}
					return Promise.resolve(row);
				},
			},
		} as never) as unknown as {
			customers: {
				update: (req: {
					customerUpdate: { externalId?: string };
					id: string;
				}) => Promise<unknown>;
			};
		};
		await client.customers.update({
			customerUpdate: { externalId: "u1" },
			id: "p1",
		});
		await client.customers.update({
			customerUpdate: { externalId: "u2" },
			id: "p2",
		});
		expect(rows.map((row) => row.externalId)).toEqual([
			"other-product-account",
			null,
		]);
	});

	test("sign-up names the customer it has just created with the account id (#89 M7)", async () => {
		interface Row {
			email: string;
			externalId: string | null;
			id: string;
			metadata: Record<string, unknown>;
		}
		type NewCustomer = Pick<Row, "email" | "metadata">;
		const rows: Row[] = [];
		const client = keepOwnedExternalIds({
			customers: {
				create: (req: NewCustomer) => {
					const row = { ...req, externalId: null, id: "p1" };
					rows.push(row);
					return Promise.resolve(row);
				},
				get: (req: { id: string }) =>
					Promise.resolve(rows.find((row) => row.id === req.id)),
				update: (req: {
					customerUpdate: { externalId: string };
					id: string;
				}) => {
					const row = rows.find((r) => r.id === req.id);
					if (row) {
						row.externalId = req.customerUpdate.externalId;
					}
					return Promise.resolve(row);
				},
			},
		} as never) as unknown as {
			customers: {
				create: (req: NewCustomer) => Promise<Row>;
				update: (req: {
					customerUpdate: { externalId: string };
					id: string;
				}) => Promise<unknown>;
			};
		};
		// The plugin's order: the customer before the account, its id after.
		const { id } = await client.customers.create({
			email: "a@example.com",
			metadata: { ...ALCHEMY_CUSTOMER_METADATA },
		});
		await client.customers.update({ customerUpdate: { externalId: "u1" }, id });
		expect(rows[0]?.externalId).toBe("u1");
		// Named once: later the id stays.
		await client.customers.update({ customerUpdate: { externalId: "u2" }, id });
		expect(rows[0]?.externalId).toBe("u1");
	});
});
