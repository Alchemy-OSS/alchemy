/**
 * Which Polar customers of the shared organization need a look (#89). It
 * only reads: customers, orders and subscriptions are listed, nothing is
 * changed. Run it once by hand; no service runs it.
 *
 *   POLAR_ACCESS_TOKEN=… POLAR_PRODUCTS=… \
 *     bun scripts/check-polar-customers.ts --server sandbox
 *
 * `POLAR_PRODUCTS` is the API server's value: it tells Alchemy's products
 * from the other ones. The output has Polar ids, never an email.
 *
 * - shared: Alchemy's account id or metadata, and another product's order or
 *   subscription. Kept when the account is deleted.
 * - unnamed: made or paid through by Alchemy, without an account id.
 * - unmarked: has an account id but no Alchemy metadata. Fine as it is; its
 *   creation date decides whether it goes with its account.
 *
 * Exits 2 on a usage or API error.
 */

import {
	createPolarClient,
	isAlchemyCustomer,
	type PolarClient,
	parsePolarProducts,
} from "../packages/auth/src/lib/payments";

export type PolarServer = "production" | "sandbox";

/** The Polar lists the script reads (fake ones in tests). */
export type PolarLists = Pick<
	PolarClient,
	"customers" | "orders" | "subscriptions"
>;

const PAGE_SIZE = 100;

export interface CustomerReport {
	shared: string[];
	/** Customers read. */
	total: number;
	unmarked: string[];
	unnamed: string[];
}

interface Bought {
	alchemy: Set<string>;
	other: Set<string>;
}

/** Customer ids by whose products they ordered or subscribed to. */
async function readBought(
	polar: PolarLists,
	productIds: ReadonlySet<string>
): Promise<Bought> {
	const bought: Bought = { alchemy: new Set(), other: new Set() };
	const add = (customerId: string, productId: string | null | undefined) => {
		if (productId) {
			const side = productIds.has(productId) ? bought.alchemy : bought.other;
			side.add(customerId);
		}
	};
	for await (const page of await polar.orders.list({ limit: PAGE_SIZE })) {
		for (const { customerId, productId } of page.result.items) {
			add(customerId, productId);
		}
	}
	const subscriptions = await polar.subscriptions.list({ limit: PAGE_SIZE });
	for await (const page of subscriptions) {
		for (const { customerId, productId } of page.result.items) {
			add(customerId, productId);
		}
	}
	return bought;
}

/** Read every customer and sort out the ones that need a look. */
export async function checkCustomers(
	polar: PolarLists,
	productIds: ReadonlySet<string>
): Promise<CustomerReport> {
	const bought = await readBought(polar, productIds);
	const report: CustomerReport = {
		shared: [],
		total: 0,
		unmarked: [],
		unnamed: [],
	};
	for await (const page of await polar.customers.list({ limit: PAGE_SIZE })) {
		for (const customer of page.result.items) {
			report.total += 1;
			const { externalId, id } = customer;
			const marked = isAlchemyCustomer(customer);
			const paysAlchemy = bought.alchemy.has(id);
			if ((externalId || marked || paysAlchemy) && bought.other.has(id)) {
				report.shared.push(id);
			}
			if (!externalId && (marked || paysAlchemy)) {
				report.unnamed.push(id);
			}
			if (externalId && !marked) {
				report.unmarked.push(id);
			}
		}
	}
	return report;
}

export function formatReport(report: CustomerReport): string {
	const lines = (["shared", "unnamed", "unmarked"] as const).map((group) => {
		const ids = report[group];
		return [`${group}: ${ids.length}`, ...ids.map((id) => `  ${id}`)].join(
			"\n"
		);
	});
	return [`${report.total} customers read.`, ...lines].join("\n");
}

export function parseArgs(argv: readonly string[]): { server: PolarServer } {
	const [flag, server, ...rest] = argv;
	if (
		flag !== "--server" ||
		(server !== "sandbox" && server !== "production") ||
		rest.length > 0
	) {
		throw new Error(
			"Usage: check-polar-customers.ts --server sandbox|production"
		);
	}
	return { server };
}

export async function runCli(input: {
	argv: readonly string[];
	connect: (server: PolarServer, token: string) => PolarLists;
	env: Readonly<Record<string, string | undefined>>;
}): Promise<string> {
	const { server } = parseArgs(input.argv);
	const token = input.env.POLAR_ACCESS_TOKEN;
	if (!token) {
		throw new Error("POLAR_ACCESS_TOKEN is not set");
	}
	const productIds = new Set(
		Object.values(parsePolarProducts(input.env.POLAR_PRODUCTS))
	);
	if (productIds.size === 0) {
		throw new Error("POLAR_PRODUCTS is not set");
	}
	const report = await checkCustomers(input.connect(server, token), productIds);
	return `Read from Polar ${server}, nothing changed.\n${formatReport(report)}`;
}

if (import.meta.main) {
	try {
		const output = await runCli({
			argv: process.argv.slice(2),
			connect: (server, token) =>
				createPolarClient({ POLAR_ACCESS_TOKEN: token, POLAR_SERVER: server }),
			env: process.env,
		});
		console.log(output);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
