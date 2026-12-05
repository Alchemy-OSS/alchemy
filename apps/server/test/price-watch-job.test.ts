import { afterEach, describe, expect, it } from "bun:test";
import { ADDONS } from "@alchemy/shared/addons";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	EU_LOCATIONS,
	PRICE_ZONE_LIST,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import {
	currentPriceBook,
	installPriceBook,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import type { FetchOutcome } from "@alchemy/shared/price-watch/evaluate";
import { pricingBody, scaleType } from "@alchemy/shared/price-watch/fixtures";
import {
	currentSalePauses,
	installSalePauses,
	isPlanPaused,
	NO_SALE_PAUSES,
} from "@alchemy/shared/sale-pauses";
import type { EmailMessage } from "../src/lib/email";
import { PRICE_WATCH_EVERY_MS, PriceWatch } from "../src/price-watch/job";
import type { OpsEvent } from "../src/services/platform-watchdog";
import {
	activePrices,
	fakePolar,
	memoryCatalogIds,
	memoryLease,
	memoryNotices,
	memoryStore,
	memorySubscriptions,
	subscriptionRef,
} from "./helpers/price-watch-fakes";

const T0 = new Date("2026-12-01T00:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (ms: number) => new Date(T0.getTime() + ms);
const ECB = { ok: true as const, value: { date: "2026-11-30", rate: 1.09 } };
/** Spark runs on CPX22: a 30% rise in Europe breaks its margin floor. */
const SPARK_RISE = pricingBody({
	factor: scaleType("cpx22", EU_LOCATIONS, 1.3),
});

afterEach(() => {
	installPriceBook(SEED_PRICE_BOOK);
	installSalePauses(NO_SALE_PAUSES);
});

function setup(
	options: {
		billingMode?: BillingMode;
		email?: boolean;
		hetzner?: boolean;
		polar?: boolean;
	} = {}
) {
	const store = memoryStore();
	const notices = memoryNotices();
	const polar = fakePolar();
	const ids = memoryCatalogIds();
	const alerts: OpsEvent[] = [];
	const emails: EmailMessage[] = [];
	const products: Record<string, string> = {};
	const fetches = {
		hetzner: { ok: true, value: pricingBody() } as FetchOutcome<unknown>,
	};
	const subscriber = subscriptionRef({
		currentPeriodEnd: at(10 * 24 * HOUR),
		serverId: "srv1",
	});
	const watch = new PriceWatch(
		{
			alert: (event) => {
				alerts.push(event);
				return Promise.resolve();
			},
			billingMode: options.billingMode ?? "subscription",
			fetchEcb: () => Promise.resolve(ECB),
			fetchHetzner:
				options.hetzner === false
					? null
					: () => Promise.resolve(fetches.hetzner),
			noticeSender: {
				activity: () => Promise.resolve(),
				brand: "Alchemy",
				email:
					options.email === false
						? null
						: {
								send: (message) => {
									emails.push(message);
									return Promise.resolve(true);
								},
							},
				webUrl: "https://app.test",
			},
			notices,
			polar: options.polar === false ? null : { api: polar, ids },
			products,
			store,
			subscriptions: memorySubscriptions([subscriber], {
				"user-srv1": "owner@example.com",
			}),
		},
		memoryLease()
	);
	return { alerts, emails, fetches, notices, polar, products, store, watch };
}

const titles = (alerts: readonly OpsEvent[]) =>
	alerts.map((alert) => alert.title);
const sparkPaused = () => isPlanPaused(currentSalePauses(), "spark", "fsn1");

describe("PriceWatch", () => {
	it("records the startup run and creates the missing Polar products without touching prices", async () => {
		const { alerts, polar, products, store, watch } = setup();
		expect(await watch.job?.tick(T0)).toBe(true);
		expect(store.snapshots).toHaveLength(1);
		expect(store.snapshots[0]?.status).toBe("ok");
		// Subscription billing: a product per plan and price zone, and per add-on.
		expect(polar.products.size).toBe(
			SELLABLE_PLAN_LIST.length * PRICE_ZONE_LIST.length + ADDONS.length
		);
		expect(polar.calls).not.toContain("replaceProductPrices");
		expect(products.spark).toBeDefined();
		expect(products["spark-us"]).toBeDefined();
		expect(products["spark-sin"]).toBeDefined();
		expect(alerts).toEqual([]);
		expect(watch.summary()).toMatchObject({
			bookVersion: 0,
			checkedAt: T0.toISOString(),
			paused: [],
			status: "ok",
		});
	});

	it("runs again only after 6 hours", async () => {
		const { store, watch } = setup();
		await watch.job?.tick(T0);
		expect(await watch.job?.tick(at(PRICE_WATCH_EVERY_MS - MINUTE))).toBe(
			false
		);
		expect(await watch.job?.tick(at(PRICE_WATCH_EVERY_MS))).toBe(true);
		expect(store.snapshots).toHaveLength(2);
	});

	it("pauses a plan whose cost rise breaks the floor, raises its price and resumes sales once Polar has it", async () => {
		const { alerts, emails, fetches, notices, polar, store, watch } = setup();
		await watch.job?.tick(T0);
		fetches.hetzner = { ok: true, value: SPARK_RISE };
		await watch.job?.tick(at(6 * HOUR));

		expect(
			store.snapshots.some((snapshot) =>
				snapshot.paused.includes("plan:spark:eu")
			)
		).toBe(true);
		const book = currentPriceBook();
		expect(book.version).toBe(1);
		const price = book.plans.spark?.priceMonthlyCents ?? 0;
		expect(price).toBeGreaterThan(2999);
		expect(price % 100).toBe(99);
		expect(activePrices(polar, "plan:spark")).toEqual([
			{ amountType: "fixed", isArchived: false, priceAmount: price },
		]);
		expect(sparkPaused()).toBe(false);
		expect(store.versions[0]?.polar.status).toBe("live");
		expect(titles(alerts)).toEqual(
			expect.arrayContaining([
				"Hetzner price change",
				"Sales paused: plan:spark:eu",
				"Prices raised (price book version 1)",
				"Sales resumed: plan:spark:eu",
				"Price book version 1 is live; 1 customer(s) notified",
			])
		);
		const paused = alerts.find((alert) =>
			alert.title.startsWith("Sales paused")
		);
		expect(paused?.message).toContain("Spark plan, per month in Europe");
		expect(paused?.message).toContain("srv1");

		expect(notices.records).toHaveLength(1);
		expect(notices.records[0]?.status).toBe("notified");
		expect(emails).toHaveLength(1);
		expect(emails[0]?.to).toBe("owner@example.com");
		expect(emails[0]?.text).toContain("$29.99 now");
		expect(emails[0]?.text).toContain(`$${(price / 100).toFixed(2)} from`);
		const [notice] = notices.records;
		expect(
			(notice?.effectiveAt?.getTime() ?? 0) - (notice?.noticeAt?.getTime() ?? 0)
		).toBeGreaterThanOrEqual(30 * 24 * HOUR);
	});

	it("keeps the old price and the pause while the Polar sync fails, alerts once, then goes live on a later retry", async () => {
		const { alerts, fetches, polar, store, watch } = setup();
		await watch.job?.tick(T0);
		polar.failWith = "Polar answered 503";
		fetches.hetzner = { ok: true, value: SPARK_RISE };
		await watch.job?.tick(at(6 * HOUR));

		expect(currentPriceBook().version).toBe(0);
		expect(sparkPaused()).toBe(true);
		expect(store.versions[0]?.polar).toMatchObject({
			attempts: 1,
			lastError: "Polar answered 503",
			status: "pending",
		});
		expect(titles(alerts)).toContain(
			"Polar sync of price book version 1 is failing"
		);
		expect(watch.summary().pendingVersion).toBe(1);

		// The second attempt waits for its backoff, the next failure is not alerted.
		await watch.job?.tick(at(6 * HOUR + MINUTE));
		expect(store.versions[0]?.polar.attempts).toBe(1);
		await watch.job?.tick(at(6 * HOUR + 6 * MINUTE));
		expect(store.versions[0]?.polar.attempts).toBe(2);
		expect(
			titles(alerts).filter((title) => title.startsWith("Polar sync"))
		).toHaveLength(1);

		polar.failWith = null;
		await watch.job?.tick(at(6 * HOUR + 30 * MINUTE));
		expect(currentPriceBook().version).toBe(1);
		expect(sparkPaused()).toBe(false);
	});

	it("puts a new price live at once without Polar (billing off), with no customer to notify", async () => {
		const { fetches, notices, store, watch } = setup({
			billingMode: "disabled",
			polar: false,
		});
		await watch.job?.tick(T0);
		fetches.hetzner = { ok: true, value: SPARK_RISE };
		await watch.job?.tick(at(6 * HOUR));
		expect(currentPriceBook().version).toBe(1);
		expect(store.versions[0]?.polar.status).toBe("live");
		expect(sparkPaused()).toBe(false);
		expect(store.versions[0]?.noticesCreatedAt).toEqual(at(6 * HOUR));
		// The fake directory still lists the subscriber: it gets its notice.
		expect(notices.records).toHaveLength(1);
	});

	it("changes nothing on a failed fetch and alerts once when the data is older than 24 hours", async () => {
		const { alerts, fetches, store, watch } = setup();
		await watch.job?.tick(T0);
		fetches.hetzner = { error: "Hetzner GET /pricing answered 503", ok: false };
		for (const hours of [6, 12, 18, 24.5, 30.5]) {
			await watch.job?.tick(at(hours * HOUR));
		}
		expect(store.snapshots).toHaveLength(6);
		expect(store.versions).toEqual([]);
		expect(currentSalePauses()).toEqual(NO_SALE_PAUSES);
		expect(titles(alerts)).toEqual(["Price data older than 24 hours"]);
		expect(watch.summary().status).toBe("stale");
	});

	it("does not reprice a set that looks wrong, alerts once, and reprices after an operator accepts it", async () => {
		const { alerts, fetches, store, watch } = setup();
		await watch.job?.tick(T0);
		fetches.hetzner = {
			ok: true,
			value: pricingBody({ factor: scaleType("cpx22", EU_LOCATIONS, 1.6) }),
		};
		await watch.job?.tick(at(6 * HOUR));
		await watch.job?.tick(at(12 * HOUR));
		expect(store.versions).toEqual([]);
		expect(sparkPaused()).toBe(true);
		expect(
			titles(alerts).filter((title) =>
				title.startsWith("Hetzner prices look wrong")
			)
		).toHaveLength(1);
		expect(watch.summary().status).toBe("suspect");

		expect(await watch.runNow({ trustFetched: true }, at(13 * HOUR))).toBe(
			true
		);
		expect(currentPriceBook().version).toBe(1);
		expect(sparkPaused()).toBe(false);
	});

	it("reports not applicable without real Hetzner billing and keeps the seed prices", async () => {
		const { watch } = setup({ hetzner: false });
		expect(watch.job).toBeNull();
		expect(watch.summary().status).toBe("not_applicable");
		expect(await watch.runNow({}, T0)).toBe(false);
		await watch.refresh(T0);
		expect(currentPriceBook()).toEqual(SEED_PRICE_BOOK);
	});
});
