/**
 * Polar products of the plan add-ons (subscription billing): one
 * seat-based monthly product for extra memory (one seat is one GB), the
 * same for extra storage once it has a price, and
 * one per sellable plan and price zone for its extra servers (one seat is
 * one extra server at the plan's monthly price in that zone). Prices come
 * from the code (`packages/shared/src/plan-addons.ts`), never typed here.
 *
 *   bun scripts/plan-addon-products.ts                 # dry run (default)
 *   POLAR_ACCESS_TOKEN=… bun scripts/plan-addon-products.ts --server sandbox
 *   POLAR_ACCESS_TOKEN=… bun scripts/plan-addon-products.ts --server sandbox --apply
 *
 * Idempotent: a product is found by its `metadata.alchemyKey` and never
 * created twice; an existing product whose active price differs from the
 * code is reported, not changed (a price change is a decision, made in
 * Polar or by the price watch). The dry run reads Polar when a token is
 * set and only prints the plan otherwise. `--apply` needs a token and an
 * explicit `--server`. Prints the `POLAR_PRODUCTS` entries to add.
 *
 * Exits 1 when a price differs, 2 on a usage or API error.
 */

import {
	POLAR_API_VERSION,
	POLAR_VERSION_HEADER,
} from "../packages/auth/src/lib/polar-version";
import { planStorageCentsPerGb } from "../packages/shared/src/addon-prices";
import { zoneLocation } from "../packages/shared/src/location-prices";
import {
	EXTRA_MEMORY_PRODUCT_SLUG,
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	extraServerProductSlug,
} from "../packages/shared/src/plan-addons";
import { PLAN_STORAGE_PRODUCT_SLUG } from "../packages/shared/src/plan-storage";
import {
	isFlatPricePlan,
	PRICE_ZONE_LIST,
	SELLABLE_PLAN_LIST,
} from "../packages/shared/src/plans";

/** Every Alchemy Polar price adds VAT on top (pricing v3). */
const TAX_BEHAVIOR = "exclusive";

export interface AddonProductSpec {
	/** `metadata.alchemyKey`: how the script finds the product again. */
	key: string;
	name: string;
	/** US cents a month per seat. */
	pricePerSeatCents: number;
	/** `POLAR_PRODUCTS` slug the API server looks the product up by. */
	slug: string;
}

/** The products the plan add-ons need, from the code's price table. */
export function planAddonProductSpecs(): AddonProductSpec[] {
	const storageCents = planStorageCentsPerGb();
	return [
		{
			key: "plan-addon:extra-memory",
			name: "Extra memory (per GB)",
			pricePerSeatCents: extraMemoryMonthlyCentsPerGb(),
			slug: EXTRA_MEMORY_PRODUCT_SLUG,
		},
		// No product while extra storage has no price (#82).
		...(storageCents === null
			? []
			: [
					{
						key: "plan-addon:plan-storage",
						name: "Extra storage (per GB)",
						pricePerSeatCents: storageCents,
						slug: PLAN_STORAGE_PRODUCT_SLUG,
					},
				]),
		...SELLABLE_PLAN_LIST.flatMap((plan) =>
			// A plan with one price everywhere has one product.
			PRICE_ZONE_LIST.filter(
				(zone) => zone.id === "eu" || !isFlatPricePlan(plan.id)
			).map((zone) => {
				const location = zoneLocation(zone);
				return {
					key: `plan-addon:extra-server:${plan.id}:${zone.id}`,
					name:
						zone.id === "eu"
							? `Extra server, ${plan.name} plan`
							: `Extra server, ${plan.name} plan (${zone.name})`,
					pricePerSeatCents: extraServerMonthlyCents(plan, location),
					slug: extraServerProductSlug(plan, location),
				};
			})
		),
	];
}

/** A product as the script reads it from Polar. */
export interface ExistingProduct {
	id: string;
	/** Active seat prices per seat, in cents. */
	seatPrices: number[];
}

/** The Polar calls the script makes (a fake one in tests). */
export interface AddonProductsApi {
	create: (spec: AddonProductSpec) => Promise<{ id: string }>;
	/** Non-archived products by `metadata.alchemyKey`. */
	existing: () => Promise<Map<string, ExistingProduct>>;
}

export type FetchLike = (
	input: string,
	init?: { body?: string; headers?: Record<string, string>; method?: string }
) => Promise<{ json: () => Promise<unknown>; ok: boolean; status: number }>;

const POLAR_URLS = {
	production: "https://api.polar.sh/v1",
	sandbox: "https://sandbox-api.polar.sh/v1",
} as const;

export type PolarServer = keyof typeof POLAR_URLS;

interface PolarProductRow {
	id: string;
	is_archived?: boolean;
	metadata?: Record<string, unknown>;
	prices?: {
		amount_type?: string;
		is_archived?: boolean;
		seat_tiers?: { tiers?: { price_per_seat?: number }[] };
	}[];
}

interface PolarProductPage {
	items: PolarProductRow[];
	pagination: { max_page: number };
}

async function polarJson(
	fetcher: FetchLike,
	url: string,
	init: Parameters<FetchLike>[1]
): Promise<unknown> {
	const response = await fetcher(url, init);
	if (!response.ok) {
		throw new Error(`Polar answered ${response.status} for ${url}`);
	}
	return await response.json();
}

function seatPrices(row: PolarProductRow): number[] {
	return (row.prices ?? [])
		.filter((price) => !price.is_archived && price.amount_type === "seat_based")
		.flatMap((price) =>
			(price.seat_tiers?.tiers ?? []).map((tier) => tier.price_per_seat ?? -1)
		);
}

/** {@link AddonProductsApi} over Polar's REST API. */
export function polarProductsApi(options: {
	fetcher: FetchLike;
	server: PolarServer;
	token: string;
}): AddonProductsApi {
	const base = POLAR_URLS[options.server];
	const headers = {
		Authorization: `Bearer ${options.token}`,
		"Content-Type": "application/json",
		[POLAR_VERSION_HEADER]: POLAR_API_VERSION,
	};
	return {
		async create(spec) {
			const body = {
				metadata: { alchemyKey: spec.key, slug: spec.slug },
				name: spec.name,
				prices: [
					{
						amount_type: "seat_based",
						price_currency: "usd",
						seat_tiers: {
							seat_tier_type: "volume",
							tiers: [
								{
									max_seats: null,
									min_seats: 1,
									price_per_seat: spec.pricePerSeatCents,
								},
							],
						},
						tax_behavior: TAX_BEHAVIOR,
					},
				],
				recurring_interval: "month",
			};
			const created = (await polarJson(options.fetcher, `${base}/products/`, {
				body: JSON.stringify(body),
				headers,
				method: "POST",
			})) as { id: string };
			return { id: created.id };
		},
		async existing() {
			const found = new Map<string, ExistingProduct>();
			for (let page = 1, last = 1; page <= last; page += 1) {
				const url = `${base}/products/?is_archived=false&limit=100&page=${page}`;
				// biome-ignore lint/performance/noAwaitInLoops: each page says how many pages there are.
				const body = (await polarJson(options.fetcher, url, {
					headers,
					method: "GET",
				})) as PolarProductPage;
				last = body.pagination.max_page;
				for (const row of body.items) {
					const key = row.metadata?.alchemyKey;
					if (typeof key === "string" && !row.is_archived) {
						found.set(key, { id: row.id, seatPrices: seatPrices(row) });
					}
				}
			}
			return found;
		},
	};
}

export type ProductAction = "create" | "created" | "exists" | "price differs";

export interface ProductLine {
	action: ProductAction;
	/** Polar id (null: not created). */
	id: string | null;
	spec: AddonProductSpec;
}

/**
 * What to do per product: `existing` null when Polar was not read (a dry
 * run without a token: everything would be created).
 */
export function productPlan(
	specs: readonly AddonProductSpec[],
	existing: ReadonlyMap<string, ExistingProduct> | null
): ProductLine[] {
	return specs.map((spec) => {
		const found = existing?.get(spec.key);
		if (!found) {
			return { action: "create", id: null, spec };
		}
		const matches =
			found.seatPrices.length === 1 &&
			found.seatPrices[0] === spec.pricePerSeatCents;
		return { action: matches ? "exists" : "price differs", id: found.id, spec };
	});
}

const dollars = (cents: number) => `US$${(cents / 100).toFixed(2)}`;

export function formatLines(lines: readonly ProductLine[]): string {
	const width = Math.max(...lines.map((line) => line.spec.slug.length));
	const rows = lines.map(
		(line) =>
			`${line.action.padEnd(13)} ${line.spec.slug.padEnd(width)}  ${dollars(line.spec.pricePerSeatCents)} a month per seat  ${line.spec.name}${line.id ? `  (${line.id})` : ""}`
	);
	const ids = Object.fromEntries(
		lines.flatMap((line) => (line.id ? [[line.spec.slug, line.id]] : []))
	);
	const counts = (["create", "created", "exists", "price differs"] as const)
		.map((action) => [
			action,
			lines.filter((line) => line.action === action).length,
		])
		.filter(([, count]) => count)
		.map(([action, count]) => `${count} ${action}`)
		.join(", ");
	return [
		...rows,
		"",
		`${lines.length} products: ${counts}.`,
		Object.keys(ids).length > 0
			? `POLAR_PRODUCTS entries: ${JSON.stringify(ids)}`
			: "No Polar ids yet: run with --apply to create the products.",
	].join("\n");
}

export interface RunOptions {
	api: AddonProductsApi | null;
	apply: boolean;
	specs?: readonly AddonProductSpec[];
}

/** Read Polar (when there is an api), create missing products when `apply`. */
export async function runPlanAddonProducts(
	options: RunOptions
): Promise<{ exitCode: number; lines: ProductLine[] }> {
	const specs = options.specs ?? planAddonProductSpecs();
	const existing = options.api ? await options.api.existing() : null;
	const lines = productPlan(specs, existing);
	if (options.apply && options.api) {
		for (const line of lines) {
			if (line.action === "create") {
				// biome-ignore lint/performance/noAwaitInLoops: one at a time, so a failure stops the run with the ids so far stored in Polar.
				line.id = (await options.api.create(line.spec)).id;
				line.action = "created";
			}
		}
	}
	const differs = lines.some((line) => line.action === "price differs");
	return { exitCode: differs ? 1 : 0, lines };
}

export interface CliArgs {
	apply: boolean;
	server: PolarServer | null;
}

export function parseArgs(argv: readonly string[]): CliArgs {
	const args: CliArgs = { apply: false, server: null };
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === "--apply") {
			args.apply = true;
		} else if (arg === "--dry-run") {
			args.apply = false;
		} else if (arg === "--server") {
			const value = argv[index + 1];
			if (value !== "sandbox" && value !== "production") {
				throw new Error("--server takes sandbox or production");
			}
			args.server = value;
			index += 1;
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	if (args.apply && !args.server) {
		throw new Error("--apply needs an explicit --server sandbox|production");
	}
	return args;
}

export async function runCli(input: {
	argv: readonly string[];
	env: Readonly<Record<string, string | undefined>>;
	fetcher: FetchLike;
}): Promise<{ exitCode: number; output: string }> {
	const args = parseArgs(input.argv);
	const token = input.env.POLAR_ACCESS_TOKEN;
	if (args.apply && !token) {
		throw new Error("--apply needs POLAR_ACCESS_TOKEN");
	}
	const server =
		args.server ??
		(input.env.POLAR_SERVER === "production" ? "production" : "sandbox");
	const api = token
		? polarProductsApi({ fetcher: input.fetcher, server, token })
		: null;
	const result = await runPlanAddonProducts({ api, apply: args.apply });
	const header = args.apply
		? `Applied to Polar ${server}.`
		: `Dry run (nothing written)${api ? `, read from Polar ${server}` : ", Polar not read: no POLAR_ACCESS_TOKEN"}.`;
	return {
		exitCode: result.exitCode,
		output: `${header}\n${formatLines(result.lines)}`,
	};
}

if (import.meta.main) {
	try {
		const result = await runCli({
			argv: process.argv.slice(2),
			env: process.env,
			fetcher: fetch as unknown as FetchLike,
		});
		console.log(result.output);
		process.exit(result.exitCode);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
