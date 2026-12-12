import { describe, expect, it } from "bun:test";

import type { EmailMessage } from "../src/lib/email";
import {
	addMonthsUtc,
	effectiveRenewal,
	noticeLines,
} from "../src/price-watch/notice-terms";
import {
	createNotices,
	type NoticeDeps,
	processNotices,
} from "../src/price-watch/notices";
import { POLAR_WRITE_OFF } from "../src/price-watch/polar-write";
import {
	fakePolar,
	memoryNotices,
	memorySubscriptions,
	subscriptionRef,
} from "./helpers/price-watch-fakes";

const T0 = new Date("2026-12-01T00:00:00.000Z");
const DAY = 24 * 60 * 60_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

const SPARK_MONTHLY = {
	field: "priceMonthlyCents",
	id: "spark",
	kind: "plan" as const,
	newCents: 3199,
	oldCents: 2999,
};
const SPARK_HOURLY = {
	field: "priceHourlyCents",
	id: "spark",
	kind: "plan" as const,
	newCents: 6,
	oldCents: 5.5,
};
const STATIC_IP_HOURLY = {
	field: "priceHourlyCents",
	id: "static-ip",
	kind: "addon" as const,
	newCents: 0.8,
	oldCents: 0.7,
};

describe("notice terms", () => {
	it("charges a subscription plan its monthly price only, a usage plan its hourly prices and metered add-ons", () => {
		const changes = [SPARK_MONTHLY, SPARK_HOURLY, STATIC_IP_HOURLY];
		expect(
			noticeLines(changes, {
				addonsOn: [],
				mode: "subscription",
				productKey: "plan:spark",
			}).map((line) => line.label)
		).toEqual(["Small plan, per month"]);
		expect(
			noticeLines(changes, {
				addonsOn: ["static-ip"],
				mode: "usage",
				productKey: "plan:spark",
			}).map((line) => line.label)
		).toEqual([
			"Small plan, per hour running",
			"Static IP + wake-on-connect, per hour running",
		]);
		expect(
			noticeLines(changes, {
				addonsOn: [],
				mode: "subscription",
				productKey: "plan:blaze",
			})
		).toEqual([]);
	});

	it("applies a new price from the first renewal at least 30 days after the notice", () => {
		// Renewal in 10 days: too soon, the one a month later applies.
		expect(effectiveRenewal(at(10 * DAY), T0)).toEqual(
			addMonthsUtc(at(10 * DAY), 1)
		);
		// Renewal in 40 days: that one.
		expect(effectiveRenewal(at(40 * DAY), T0)).toEqual(at(40 * DAY));
	});

	it("keeps the day of the month and clamps to the month's last day", () => {
		expect(addMonthsUtc(new Date("2027-01-31T12:00:00.000Z"), 1)).toEqual(
			new Date("2027-02-28T12:00:00.000Z")
		);
		expect(addMonthsUtc(new Date("2027-03-15T00:00:00.000Z"), -1)).toEqual(
			new Date("2027-02-15T00:00:00.000Z")
		);
	});
});

function setup(options: { email?: boolean; polarWrite?: boolean } = {}) {
	const notices = memoryNotices();
	const polar = fakePolar();
	const emails: EmailMessage[] = [];
	const activity: string[] = [];
	const refs = [
		subscriptionRef({ currentPeriodEnd: at(10 * DAY), serverId: "srv1" }),
	];
	const subscriptions = memorySubscriptions(refs, {
		"user-srv1": "owner@example.com",
	});
	const deps: NoticeDeps = {
		activity: (entry) => {
			activity.push(entry.type);
			return Promise.resolve();
		},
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
		notices,
		polar,
		polarWrite: options.polarWrite ?? true,
		productId: (key) => (key === "plan:spark" ? "prod_spark" : null),
		subscriptions,
		webUrl: "https://app.test",
	};
	return { activity, deps, emails, notices, polar, refs };
}

describe("price notices", () => {
	it("emails the owner, then moves the subscription in the period before the date, then applies it", async () => {
		const { activity, deps, emails, notices, polar } = setup();
		expect(
			await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0)
		).toBe(1);

		const sent = await processNotices(deps, T0);
		expect(sent.sent).toBe(1);
		expect(emails[0]?.to).toBe("owner@example.com");
		expect(emails[0]?.subject).toContain("Server srv1");
		expect(emails[0]?.text).toContain("Small plan, per month");
		expect(emails[0]?.text).toContain(
			"$29.99 now, $31.99 from 11 January 2027"
		);
		expect(emails[0]?.html).toContain("https://app.test/servers/srv1/settings");
		expect(activity).toEqual(["billing.price_notice"]);
		const effective = notices.records[0]?.effectiveAt ?? T0;
		expect(effective).toEqual(new Date("2027-01-11T00:00:00.000Z"));

		// Still the current period: nothing moves yet, the old price stays.
		expect((await processNotices(deps, at(5 * DAY))).scheduled).toBe(0);
		expect(polar.moves).toEqual([]);

		// The period that ends on the effective renewal has started.
		const moved = await processNotices(deps, at(10 * DAY));
		expect(moved.scheduled).toBe(1);
		expect(polar.moves).toEqual([
			{ productId: "prod_spark", subscriptionId: "sub-srv1" },
		]);

		expect((await processNotices(deps, effective)).applied).toBe(1);
		expect(notices.records[0]?.status).toBe("applied");
	});

	it("folds an unsent notice into a later one, keeping what the customer pays today as the old price", async () => {
		const { deps, notices } = setup({ email: false });
		await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0);
		await createNotices(
			deps,
			{
				changes: [{ ...SPARK_MONTHLY, newCents: 3399, oldCents: 3199 }],
				version: 2,
			},
			at(DAY)
		);
		expect(notices.records.map((record) => record.status)).toEqual([
			"superseded",
			"pending",
		]);
		expect(notices.records[1]?.lines).toEqual([
			expect.objectContaining({ newCents: 3399, oldCents: 2999 }),
		]);
	});

	it("cancels the notice of a subscription that ended", async () => {
		const { deps, notices, refs } = setup();
		await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0);
		refs.length = 0;
		expect((await processNotices(deps, T0)).canceled).toBe(1);
		expect(notices.records[0]?.status).toBe("canceled");
	});

	it("never raises a price without the email: no transport is a failure, retried with a growing wait", async () => {
		const { deps, notices, polar } = setup({ email: false });
		await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0);
		const first = await processNotices(deps, T0);
		expect(first.failures).toHaveLength(1);
		expect(first.failures[0]).toContain("Email is not configured");
		expect(notices.records[0]).toMatchObject({
			attempts: 1,
			status: "pending",
		});
		// Not retried before its backoff.
		await processNotices(deps, at(60_000));
		expect(notices.records[0]?.attempts).toBe(1);
		// The second failure is recorded but not alerted again.
		const second = await processNotices(deps, at(10 * 60_000));
		expect(second.failures).toEqual([]);
		expect(notices.records[0]?.attempts).toBe(2);
		expect(polar.moves).toEqual([]);
	});

	it("moves no subscription while PRICE_WATCH_POLAR_WRITE is off: the hold is counted once and the move happens once writes are on", async () => {
		const { deps, notices, polar } = setup({ polarWrite: false });
		await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0);
		expect((await processNotices(deps, T0)).sent).toBe(1);

		const held = await processNotices(deps, at(10 * DAY));
		expect(held).toMatchObject({ failures: [], held: 1, scheduled: 0 });
		expect(notices.records[0]).toMatchObject({
			attempts: 0,
			lastError: POLAR_WRITE_OFF,
			status: "notified",
		});
		expect((await processNotices(deps, at(11 * DAY))).held).toBe(0);
		expect(polar.moves).toEqual([]);
		expect(polar.calls).not.toContain("moveToCurrentPrice");

		const moved = await processNotices(
			{ ...deps, polarWrite: true },
			at(12 * DAY)
		);
		expect(moved).toMatchObject({ held: 0, scheduled: 1 });
		expect(polar.moves).toEqual([
			{ productId: "prod_spark", subscriptionId: "sub-srv1" },
		]);
		expect(notices.records[0]).toMatchObject({
			lastError: null,
			status: "scheduled",
		});
	});

	it("reads the billing period from Polar when the server record has none", async () => {
		const { deps, emails, polar, refs } = setup();
		refs[0] = subscriptionRef({ currentPeriodEnd: null, serverId: "srv1" });
		polar.periodEnds.set("sub-srv1", at(40 * DAY));
		await createNotices(deps, { changes: [SPARK_MONTHLY], version: 1 }, T0);
		await processNotices(deps, T0);
		expect(emails[0]?.text).toContain("from 10 January 2027");
	});
});
