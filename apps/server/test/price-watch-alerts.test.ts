import { describe, expect, it } from "bun:test";
import { EU_LOCATIONS } from "@alchemy/shared/plans";
import { SEED_PRICE_BOOK } from "@alchemy/shared/price-book";
import { evaluatePriceWatch } from "@alchemy/shared/price-watch/evaluate";
import { pricingBody, scaleType } from "@alchemy/shared/price-watch/fixtures";
import type { PriceItem } from "@alchemy/shared/price-watch/items";

import {
	itemLabel,
	losingSubscriptions,
	runAlerts,
} from "../src/price-watch/alerts";
import { subscriptionRef } from "./helpers/price-watch-fakes";

const T0 = new Date("2026-12-01T00:00:00.000Z");
const T1 = new Date("2026-12-01T06:00:00.000Z");
const ECB = { ok: true as const, value: { date: "2026-11-30", rate: 1.09 } };
const SPARK_RISE_LINE =
	/Small plan, per month in Europe: cost \$\d+\.\d{4} \(was \$\d+\.\d{4}\), price \$23\.99, margin -?\d+\.\d%/;

function twoRuns(factor: number) {
	const base = evaluatePriceWatch({
		book: SEED_PRICE_BOOK,
		ecb: ECB,
		hetzner: { ok: true, value: pricingBody() },
		now: T0,
		previous: null,
	});
	const next = evaluatePriceWatch({
		book: SEED_PRICE_BOOK,
		ecb: ECB,
		hetzner: {
			ok: true,
			value: pricingBody({ factor: scaleType("cpx22", EU_LOCATIONS, factor) }),
		},
		now: T1,
		previous: base.state,
	});
	return { base, next };
}

const item = (overrides: Partial<PriceItem>): PriceItem => ({
	costCents: 100,
	field: "priceHourlyCents",
	floor: 0.1,
	id: "spark",
	key: "plan:spark:eu:priceHourlyCents",
	kind: "plan",
	margin: 0.05,
	metric: "gross",
	priceCents: 5.5,
	resumeAt: 0.12,
	sellable: true,
	unit: "plan:spark:eu",
	zone: "eu",
	...overrides,
});

describe("price watch alerts", () => {
	it("names each moved item with its old and new cost, our price and the margin", () => {
		const { base, next } = twoRuns(1.3);
		const events = runAlerts({
			at: T1,
			evaluation: next,
			previousItems: new Map(base.items.map((entry) => [entry.key, entry])),
			previousStatus: "ok",
			published: null,
			refs: [subscriptionRef({ serverId: "srv1" })],
		});
		const change = events.find(
			(event) => event.title === "Hetzner price change"
		);
		expect(change?.message).toContain("server_type:cpx22:nbg1:monthly");
		expect(change?.message).toMatch(SPARK_RISE_LINE);
		expect(change?.message).toContain("srv1");
	});

	it("says a cost decrease never lowers a price, and alerts nothing else for it", () => {
		const { base, next } = twoRuns(0.9);
		const events = runAlerts({
			at: T1,
			evaluation: next,
			previousItems: new Map(base.items.map((entry) => [entry.key, entry])),
			previousStatus: "ok",
			published: null,
			refs: [],
		});
		expect(events.map((event) => event.title)).toEqual([
			"Hetzner price change",
		]);
		expect(events[0]?.message).toContain(
			"Cost decreases never lower our prices automatically."
		);
		expect(events[0]?.message).toContain(
			"No existing subscription earns below the margin floor."
		);
	});

	it("counts a usage plan's metered add-on among the subscriptions of a losing add-on", () => {
		const text = losingSubscriptions(
			[
				item({
					field: "priceHourlyCents",
					id: "static-ip",
					key: "addon:static-ip:priceHourlyCents",
					kind: "addon",
					unit: "addon:static-ip",
					zone: null,
				}),
			],
			[
				subscriptionRef({
					addonsOn: ["static-ip"],
					mode: "usage",
					serverId: "srv1",
				}),
				subscriptionRef({ serverId: "srv2" }),
			]
		);
		expect(text).toContain(
			"- addon:static-ip: 1 subscription(s), servers srv1"
		);
		expect(text).not.toContain("srv2");
	});

	it("labels add-on items without a zone", () => {
		expect(
			itemLabel({
				field: "priceMonthlyCents",
				id: "static-ip",
				kind: "addon",
				zone: null,
			})
		).toBe("Static IP + wake-on-connect, per month");
	});
});
