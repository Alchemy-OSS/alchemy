import type { PolarClient } from "@alchemy/auth/lib/payments";
import { PolarCatalogEntry } from "@alchemy/db/models/polar-catalog.model";

import type {
	MeterSpec,
	PolarCatalogSpec,
	PriceSpec,
	ProductSpec,
} from "./polar-catalog";

/**
 * Brings Polar in line with a price book's catalog (`polarCatalogFor`):
 * creates missing meters and products, and replaces a product's prices
 * when they differ. Polar archives replaced prices; existing subscribers
 * keep the price they signed up at until their notice moves them (see
 * `notices.ts`), so only new purchases pay the new price at once.
 */

/**
 * The tax behavior of every Alchemy Polar price (pricing v3, CEO, 10 Dec
 * 2026): VAT is added on top at checkout. Polar's default ("location")
 * makes EU prices tax-inclusive, so up to 27% VAT would come out of our
 * price and every EU sale would lose money; "inclusive" does the same
 * everywhere. Never anything but "exclusive".
 */
export const POLAR_TAX_BEHAVIOR = "exclusive" as const;

/** A price as Polar returns it (the fields the sync compares). */
export interface PolarPriceView {
	amountType: string;
	isArchived: boolean;
	meterId?: string;
	priceAmount?: number;
	/** null: the organization's default (not necessarily exclusive). */
	taxBehavior?: string | null;
	unitAmount?: string;
}

export type PolarPriceInput =
	| {
			amountType: "fixed";
			priceAmount: number;
			taxBehavior: typeof POLAR_TAX_BEHAVIOR;
	  }
	| {
			amountType: "metered_unit";
			meterId: string;
			taxBehavior: typeof POLAR_TAX_BEHAVIOR;
			unitAmount: string;
	  };

/** The Polar calls the price watch makes (a fake one in tests). */
export interface PolarCatalogApi {
	createMeter: (spec: MeterSpec) => Promise<{ id: string }>;
	createProduct: (input: {
		key: string;
		name: string;
		prices: PolarPriceInput[];
	}) => Promise<{ id: string }>;
	getProductPrices: (productId: string) => Promise<PolarPriceView[]>;
	/** Move a subscription to its product's current prices from its next cycle. */
	moveToCurrentPrice: (
		subscriptionId: string,
		productId: string
	) => Promise<void>;
	replaceProductPrices: (
		productId: string,
		prices: PolarPriceInput[]
	) => Promise<void>;
	/** The end of a subscription's current billing period (null: unknown). */
	subscriptionPeriodEnd: (subscriptionId: string) => Promise<Date | null>;
}

/** Polar ids the sync created, by catalog key (MongoDB `polar_catalog`). */
export interface CatalogIds {
	all: () => Promise<Map<string, string>>;
	set: (key: string, kind: "product" | "meter", id: string) => Promise<void>;
}

export const mongoCatalogIds: CatalogIds = {
	async all() {
		const entries = await PolarCatalogEntry.find().lean().exec();
		return new Map(entries.map((entry) => [entry.key, entry.polarId]));
	},
	async set(key, kind, polarId) {
		await PolarCatalogEntry.updateOne(
			{ key },
			{ $set: { kind, polarId, updatedAt: new Date() } },
			{ upsert: true }
		).exec();
	},
};

/** The SDK behind {@link PolarCatalogApi}. */
export function polarCatalogApi(polar: PolarClient): PolarCatalogApi {
	return {
		async createMeter(spec) {
			const meter = await polar.meters.create({
				aggregation: { func: "sum", property: spec.sumOf },
				filter: {
					clauses: spec.clauses.map((clause) => ({
						operator: "eq",
						property: clause.property,
						value: clause.value,
					})),
					conjunction: "and",
				},
				metadata: { alchemyKey: spec.key },
				name: spec.name,
			});
			return { id: meter.id };
		},
		async createProduct(input) {
			const product = await polar.products.create({
				metadata: { alchemyKey: input.key },
				name: input.name,
				prices: input.prices,
				recurringInterval: "month",
			});
			return { id: product.id };
		},
		async getProductPrices(productId) {
			const product = await polar.products.get({ id: productId });
			return product.prices.map((price) => price as PolarPriceView);
		},
		async moveToCurrentPrice(subscriptionId, productId) {
			await polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { productId, prorationBehavior: "next_period" },
			});
		},
		async replaceProductPrices(productId, prices) {
			await polar.products.update({
				id: productId,
				productUpdate: { prices },
			});
		},
		async subscriptionPeriodEnd(subscriptionId) {
			const subscription = await polar.subscriptions.get({
				id: subscriptionId,
			});
			return subscription.currentPeriodEnd ?? null;
		},
	};
}

const AMOUNT_TOLERANCE = 1e-9;

/**
 * Whether a product's active prices are exactly `wanted`, tax behavior
 * included: a price that is not {@link POLAR_TAX_BEHAVIOR} (e.g. created
 * before pricing v3 with the organization's default) never matches, so the
 * sync replaces it.
 */
export function pricesMatch(
	current: readonly PolarPriceView[],
	wanted: readonly PolarPriceInput[]
): boolean {
	const active = current.filter((price) => !price.isArchived);
	if (active.length !== wanted.length) {
		return false;
	}
	return wanted.every((want) =>
		active.some(
			(price) =>
				price.taxBehavior === want.taxBehavior &&
				(want.amountType === "fixed"
					? price.amountType === "fixed" &&
						price.priceAmount === want.priceAmount
					: price.amountType === "metered_unit" &&
						price.meterId === want.meterId &&
						Math.abs(Number(price.unitAmount) - Number(want.unitAmount)) <
							AMOUNT_TOLERANCE)
		)
	);
}

export interface PolarSyncResult {
	createdMeters: string[];
	createdProducts: string[];
	/** Product id per `POLAR_PRODUCTS` slug, for slugs the env does not map. */
	productIds: Record<string, string>;
	updatedProducts: string[];
}

interface SyncDeps {
	api: PolarCatalogApi;
	/**
	 * Only create what is missing; leave the prices of existing products
	 * alone (the startup check of the live book: a price never changes
	 * without a new price book version).
	 */
	createOnly?: boolean;
	ids: CatalogIds;
	/** `POLAR_PRODUCTS` (slug to product id); wins over ids the sync created. */
	products: Readonly<Record<string, string>>;
}

/** Meter ids by key; a meter a price needs is created on first use. */
function meterResolver(
	deps: SyncDeps,
	specs: readonly MeterSpec[],
	known: Map<string, string>,
	result: PolarSyncResult
): (key: string) => Promise<string> {
	return async (key) => {
		const existing = known.get(key);
		if (existing) {
			return existing;
		}
		const spec = specs.find((meter) => meter.key === key);
		if (!spec) {
			throw new Error(`The Polar meter ${key} is not in the catalog`);
		}
		const created = await deps.api.createMeter(spec);
		await deps.ids.set(key, "meter", created.id);
		known.set(key, created.id);
		result.createdMeters.push(key);
		return created.id;
	};
}

async function priceInputs(
	prices: readonly PriceSpec[],
	meterId: (key: string) => Promise<string>
): Promise<PolarPriceInput[]> {
	const inputs: PolarPriceInput[] = [];
	for (const price of prices) {
		inputs.push(
			price.kind === "fixed"
				? {
						amountType: "fixed",
						priceAmount: price.amountCents,
						taxBehavior: POLAR_TAX_BEHAVIOR,
					}
				: {
						amountType: "metered_unit",
						meterId: await meterId(price.meterKey),
						taxBehavior: POLAR_TAX_BEHAVIOR,
						unitAmount: price.unitAmount,
					}
		);
	}
	return inputs;
}

async function syncProduct(
	spec: ProductSpec,
	deps: SyncDeps,
	context: {
		catalog: ReadonlyMap<string, string>;
		meterId: (key: string) => Promise<string>;
		result: PolarSyncResult;
	}
): Promise<void> {
	const { catalog, meterId, result } = context;
	const productId = deps.products[spec.slug] ?? catalog.get(spec.key);
	if (!productId) {
		const created = await deps.api.createProduct({
			key: spec.key,
			name: spec.name,
			prices: await priceInputs(spec.prices, meterId),
		});
		await deps.ids.set(spec.key, "product", created.id);
		result.createdProducts.push(spec.key);
		result.productIds[spec.slug] = created.id;
		return;
	}
	if (!deps.products[spec.slug]) {
		result.productIds[spec.slug] = productId;
	}
	if (deps.createOnly) {
		return;
	}
	const prices = await priceInputs(spec.prices, meterId);
	if (!pricesMatch(await deps.api.getProductPrices(productId), prices)) {
		await deps.api.replaceProductPrices(productId, prices);
		result.updatedProducts.push(spec.key);
	}
}

/**
 * Sync `spec` to Polar: create missing products (and the meters their
 * prices need), and replace the prices of a product whose active prices
 * differ (unless `createOnly`). Throws on the first Polar error; a retry
 * continues where it stopped (created ids are stored at once).
 */
export async function syncPolarCatalog(
	spec: PolarCatalogSpec,
	deps: SyncDeps
): Promise<PolarSyncResult> {
	const catalog = await deps.ids.all();
	const result: PolarSyncResult = {
		createdMeters: [],
		createdProducts: [],
		productIds: {},
		updatedProducts: [],
	};
	const meterId = meterResolver(
		deps,
		spec.meters,
		new Map([...catalog].filter(([key]) => key.startsWith("meter:"))),
		result
	);
	for (const product of spec.products) {
		await syncProduct(product, deps, { catalog, meterId, result });
	}
	return result;
}
