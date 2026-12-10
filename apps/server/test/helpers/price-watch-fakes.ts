import type {
	NoticeRecord,
	NoticeStore,
} from "../../src/price-watch/notice-store";
import type { MeterSpec } from "../../src/price-watch/polar-catalog";
import type {
	CatalogIds,
	PolarCatalogApi,
	PolarPriceInput,
	PolarPriceView,
} from "../../src/price-watch/polar-sync";
import type {
	BookRecord,
	PriceWatchStore,
	SnapshotRecord,
} from "../../src/price-watch/store";
import type {
	SubscriptionDirectory,
	SubscriptionRef,
} from "../../src/price-watch/subscribers";
import type { PlatformLease } from "../../src/scheduler/platform-job";

/**
 * In-memory stand-ins for the price watch's MongoDB stores, Polar, the
 * subscription directory and the platform lease, with the same contracts
 * as the real ones (see `price-watch/store.ts` and `notice-store.ts`).
 */

const byVersion = (direction: 1 | -1) => (a: BookRecord, b: BookRecord) =>
	(a.book.version - b.book.version) * direction;

export function memoryStore(): PriceWatchStore & {
	snapshots: SnapshotRecord[];
	versions: BookRecord[];
} {
	const snapshots: SnapshotRecord[] = [];
	const versions: BookRecord[] = [];
	const live = () =>
		versions.filter((record) => record.polar.status === "live");
	const newestLive = () => [...live()].sort(byVersion(-1))[0] ?? null;
	return {
		awaitingNotices: () =>
			Promise.resolve(
				live()
					.filter((record) => record.noticesCreatedAt === null)
					.sort(byVersion(1))
			),
		books: (limit) =>
			Promise.resolve([...versions].sort(byVersion(-1)).slice(0, limit)),
		latestSnapshot: () => Promise.resolve(snapshots.at(-1) ?? null),
		liveBefore: (version) =>
			Promise.resolve(
				live()
					.filter((record) => record.book.version < version)
					.sort(byVersion(-1))[0] ?? null
			),
		liveBook: () => Promise.resolve(newestLive()),
		pendingBook: () => {
			const floor = newestLive()?.book.version ?? 0;
			return Promise.resolve(
				versions
					.filter(
						(record) =>
							record.polar.status === "pending" && record.book.version > floor
					)
					.sort(byVersion(-1))[0] ?? null
			);
		},
		publishBook: (record) => {
			if (
				versions.some((entry) => entry.book.version === record.book.version)
			) {
				return Promise.resolve(false);
			}
			versions.push(structuredClone(record));
			return Promise.resolve(true);
		},
		saveSnapshot: (snapshot) => {
			snapshots.push(structuredClone(snapshot));
			return Promise.resolve();
		},
		snapshots,
		supersedePending: (version) => {
			for (const record of versions) {
				if (
					record.polar.status === "pending" &&
					record.book.version < version
				) {
					record.polar = { ...record.polar, status: "superseded" };
				}
			}
			return Promise.resolve();
		},
		updateBook: (version, patch) => {
			const record = versions.find((entry) => entry.book.version === version);
			if (record) {
				Object.assign(record, structuredClone(patch));
			}
			return Promise.resolve();
		},
		versions,
	};
}

const LOOKAHEAD_MS = 32 * 24 * 60 * 60_000;

export function memoryNotices(): NoticeStore & { records: NoticeRecord[] } {
	const records: NoticeRecord[] = [];
	return {
		counts: () => {
			const counts: Record<string, number> = {};
			for (const record of records) {
				counts[record.status] = (counts[record.status] ?? 0) + 1;
			}
			return Promise.resolve(counts);
		},
		due: (now) =>
			Promise.resolve(
				records.filter(
					(record) =>
						record.status === "pending" ||
						(record.status === "notified" &&
							record.effectiveAt !== null &&
							record.effectiveAt.getTime() <= now.getTime() + LOOKAHEAD_MS) ||
						(record.status === "scheduled" &&
							record.effectiveAt !== null &&
							record.effectiveAt <= now)
				)
			),
		insert: (notice, now) => {
			if (
				records.some(
					(record) =>
						record.subscriptionId === notice.subscriptionId &&
						record.bookVersion === notice.bookVersion
				)
			) {
				return Promise.resolve(false);
			}
			records.push({
				...structuredClone(notice),
				attemptedAt: null,
				attempts: 0,
				createdAt: now,
				effectiveAt: null,
				id: `notice-${records.length + 1}`,
				lastError: null,
				noticeAt: null,
				status: "pending",
			});
			return Promise.resolve(true);
		},
		open: (subscriptionId) =>
			Promise.resolve(
				records.filter(
					(record) =>
						record.subscriptionId === subscriptionId &&
						(record.status === "pending" || record.status === "notified")
				)
			),
		records,
		update: (id, patch) => {
			const record = records.find((entry) => entry.id === id);
			if (record) {
				Object.assign(record, patch);
			}
			return Promise.resolve();
		},
	};
}

export function memorySubscriptions(
	refs: SubscriptionRef[],
	owners: Record<string, string> = {}
): SubscriptionDirectory {
	return {
		all: () => Promise.resolve(refs),
		find: (subscriptionId) =>
			Promise.resolve(
				refs.find((ref) => ref.subscriptionId === subscriptionId) ?? null
			),
		owners: (userIds) => {
			const found = new Map<string, string>();
			for (const id of userIds) {
				const email = owners[id];
				if (email) {
					found.set(id, email);
				}
			}
			return Promise.resolve(found);
		},
	};
}

/** A subscription of server `serverId` on a plan (Falkenstein unless told otherwise). */
export function subscriptionRef(
	overrides: Partial<SubscriptionRef> & { serverId: string }
): SubscriptionRef {
	return {
		addonsOn: [],
		currentPeriodEnd: null,
		location: "fsn1",
		mode: "subscription",
		productKey: "plan:spark",
		serverName: `Server ${overrides.serverId}`,
		subscriptionId: `sub-${overrides.serverId}`,
		userId: `user-${overrides.serverId}`,
		...overrides,
	};
}

interface FakeProduct {
	key: string;
	name: string;
	prices: PolarPriceView[];
}

const view = (price: PolarPriceInput): PolarPriceView =>
	price.amountType === "fixed"
		? {
				amountType: "fixed",
				isArchived: false,
				priceAmount: price.priceAmount,
				taxBehavior: price.taxBehavior,
			}
		: {
				amountType: "metered_unit",
				isArchived: false,
				meterId: price.meterId,
				taxBehavior: price.taxBehavior,
				unitAmount: price.unitAmount,
			};

/**
 * A fake Polar catalog API: products, meters and subscription moves.
 * `failWith` makes every call throw; `failWhen` fails the calls it
 * returns true for (by method name).
 */
export class FakePolar implements PolarCatalogApi {
	readonly calls: string[] = [];
	failWhen: ((name: string) => boolean) | null = null;
	failWith: string | null = null;
	readonly meters = new Map<string, string>();
	readonly moves: { productId: string; subscriptionId: string }[] = [];
	readonly periodEnds = new Map<string, Date>();
	readonly products = new Map<string, FakeProduct>();

	createMeter = (spec: MeterSpec): Promise<{ id: string }> => {
		this.call("createMeter");
		const id = `meter_${this.meters.size + 1}`;
		this.meters.set(id, spec.key);
		return Promise.resolve({ id });
	};

	createProduct = (input: {
		key: string;
		name: string;
		prices: PolarPriceInput[];
	}): Promise<{ id: string }> => {
		this.call("createProduct");
		const id = `prod_${this.products.size + 1}`;
		this.products.set(id, {
			key: input.key,
			name: input.name,
			prices: input.prices.map(view),
		});
		return Promise.resolve({ id });
	};

	getProductPrices = (productId: string): Promise<PolarPriceView[]> => {
		this.call("getProductPrices");
		return Promise.resolve(this.products.get(productId)?.prices ?? []);
	};

	moveToCurrentPrice = (
		subscriptionId: string,
		productId: string
	): Promise<void> => {
		this.call("moveToCurrentPrice");
		this.moves.push({ productId, subscriptionId });
		return Promise.resolve();
	};

	replaceProductPrices = (
		productId: string,
		prices: PolarPriceInput[]
	): Promise<void> => {
		this.call("replaceProductPrices");
		const product = this.products.get(productId);
		if (product) {
			product.prices = [
				...product.prices.map((price) => ({ ...price, isArchived: true })),
				...prices.map(view),
			];
		}
		return Promise.resolve();
	};

	subscriptionPeriodEnd = (subscriptionId: string): Promise<Date | null> => {
		this.call("subscriptionPeriodEnd");
		return Promise.resolve(this.periodEnds.get(subscriptionId) ?? null);
	};

	private call(name: string): void {
		if (this.failWith) {
			throw new Error(this.failWith);
		}
		if (this.failWhen?.(name)) {
			throw new Error(`Polar answered 500 to ${name}`);
		}
		this.calls.push(name);
	}
}

export function fakePolar(): FakePolar {
	return new FakePolar();
}

/** Active prices of the fake product created for a catalog key. */
export function activePrices(polar: FakePolar, key: string): PolarPriceView[] {
	for (const product of polar.products.values()) {
		if (product.key === key) {
			return product.prices.filter((price) => !price.isArchived);
		}
	}
	return [];
}

export function memoryCatalogIds(): CatalogIds & {
	entries: Map<string, string>;
} {
	const entries = new Map<string, string>();
	return {
		all: () => Promise.resolve(new Map(entries)),
		entries,
		set: (key, _kind, id) => {
			entries.set(key, id);
			return Promise.resolve();
		},
	};
}

/** One lease shared by the instances of a test; set `holder` to simulate another instance. */
export class MemoryLease implements PlatformLease {
	holder: string | null = null;

	acquire = (_name: string, holder: string): Promise<boolean> => {
		if (this.holder && this.holder !== holder) {
			return Promise.resolve(false);
		}
		this.holder = holder;
		return Promise.resolve(true);
	};

	release = (_name: string, holder: string): Promise<void> => {
		if (this.holder === holder) {
			this.holder = null;
		}
		return Promise.resolve();
	};
}

export function memoryLease(): MemoryLease {
	return new MemoryLease();
}
