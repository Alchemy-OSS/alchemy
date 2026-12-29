import { describe, expect, test } from "bun:test";

import {
	checkCustomers,
	type PolarLists,
	parseArgs,
	runCli,
} from "./check-polar-customers";

const OURS = "prod_ember";
const OTHER = "prod_other";

interface Purchase {
	customerId: string;
	productId: string | null;
}

/** Only the lists exist, each with one row a page: nothing can be written. */
function fakeLists(input: {
	customers: {
		externalId: string | null;
		id: string;
		metadata: Record<string, unknown>;
	}[];
	orders?: Purchase[];
	subscriptions?: Purchase[];
}): PolarLists {
	const pages = (rows: readonly unknown[] = []) => ({
		list: () =>
			Promise.resolve(rows.map((row) => ({ result: { items: [row] } }))),
	});
	return {
		customers: pages(input.customers),
		orders: pages(input.orders),
		subscriptions: pages(input.subscriptions),
	} as unknown as PolarLists;
}

const marked = { createdBy: "alchemy" };

const LISTS = {
	customers: [
		{ externalId: "u1", id: "c1", metadata: marked },
		{ externalId: "u2", id: "c2", metadata: {} },
		{ externalId: null, id: "c3", metadata: marked },
		{ externalId: null, id: "c4", metadata: {} },
		{ externalId: null, id: "c5", metadata: {} },
	],
	orders: [
		{ customerId: "c1", productId: OURS },
		{ customerId: "c1", productId: null },
		{ customerId: "c5", productId: OTHER },
	],
	subscriptions: [
		{ customerId: "c2", productId: OTHER },
		{ customerId: "c4", productId: OURS },
		{ customerId: "c4", productId: OTHER },
	],
};

describe("check-polar-customers", () => {
	test("sorts the customers that need a look", async () => {
		expect(await checkCustomers(fakeLists(LISTS), new Set([OURS]))).toEqual({
			shared: ["c2", "c4"],
			total: 5,
			unmarked: ["c2"],
			unnamed: ["c3", "c4"],
		});
	});

	test("prints Polar ids for the chosen server", async () => {
		const servers: string[] = [];
		const output = await runCli({
			argv: ["--server", "sandbox"],
			connect: (server) => {
				servers.push(server);
				return fakeLists(LISTS);
			},
			env: {
				POLAR_ACCESS_TOKEN: "test-token",
				POLAR_PRODUCTS: JSON.stringify({ ember: OURS }),
			},
		});
		expect(servers).toEqual(["sandbox"]);
		expect(output).toContain("5 customers read.");
		expect(output).toContain("shared: 2\n  c2\n  c4");
		expect(output).not.toContain("test-token");
	});

	test("needs a server, a token and the products", async () => {
		expect(() => parseArgs([])).toThrow("Usage");
		expect(() => parseArgs(["--server", "other"])).toThrow("Usage");
		expect(() => parseArgs(["--server", "sandbox", "--apply"])).toThrow(
			"Usage"
		);
		const connect = () => fakeLists(LISTS);
		const argv = ["--server", "production"];
		await expect(runCli({ argv, connect, env: {} })).rejects.toThrow(
			"POLAR_ACCESS_TOKEN"
		);
		await expect(
			runCli({ argv, connect, env: { POLAR_ACCESS_TOKEN: "test-token" } })
		).rejects.toThrow("POLAR_PRODUCTS");
	});
});
