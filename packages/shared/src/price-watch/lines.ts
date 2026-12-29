import { planServerTypes } from "../hetzner-offers";
import {
	type HetznerPricingResponse,
	HetznerPricingResponseSchema,
} from "../hetzner-pricing";
import { isFlatPricePlan, PLAN_LIST } from "../plans";

/**
 * Hetzner price lines: the parts of `GET /v1/pricing` our costs read,
 * flattened to one net amount (in the response currency) per key, so two
 * fetches can be stored, diffed and sanity checked:
 *
 *   server_type:cpx22:nbg1:hourly    server_type:cpx22:nbg1:monthly
 *   floating_ip:ipv4:fsn1:monthly    primary_ip:ipv4:fsn1:monthly
 *   volume:gb_month
 *
 * Server types are those of our plans (retired ones included).
 */

export type PriceLines = Record<string, number>;

export interface PriceSet {
	currency: string;
	lines: PriceLines;
}

export interface LineChange {
	line: string;
	/** null: the line is new. */
	newAmount: number | null;
	/** null: the line disappeared. */
	oldAmount: number | null;
}

export type PriceSetProblem =
	| { kind: "parse_failed"; message: string }
	| { kind: "currency_changed"; newCurrency: string; oldCurrency: string }
	| { kind: "line_missing"; line: string; oldAmount: number }
	| { kind: "line_jump"; line: string; newAmount: number; oldAmount: number };

/** A line moving more than this fraction at once is not trusted (sanity guard). */
export const MAX_LINE_MOVE = 0.5;

/** One plain sentence per sanity problem (alerts, operator view). */
export function problemText(problem: PriceSetProblem): string {
	switch (problem.kind) {
		case "parse_failed":
			return `The Hetzner price list could not be read: ${problem.message}`;
		case "currency_changed":
			return `Hetzner's currency changed from ${problem.oldCurrency} to ${problem.newCurrency}`;
		case "line_missing":
			return `${problem.line} is missing (was ${problem.oldAmount})`;
		default:
			return `${problem.line} moved from ${problem.oldAmount} to ${problem.newAmount}, more than ${MAX_LINE_MOVE * 100}% at once`;
	}
}

function amount(value: string, line: string): number {
	const parsed = Number(value);
	if (value.trim() === "" || !Number.isFinite(parsed) || parsed < 0) {
		throw new Error(`Invalid price "${value}" for ${line}`);
	}
	return parsed;
}

/**
 * Parse a raw `GET /v1/pricing` body into a price set. Throws with a
 * readable message when the body does not have the expected shape.
 */
export function priceSetFromPricing(body: unknown): PriceSet {
	const parsed = HetznerPricingResponseSchema.safeParse(body);
	if (!parsed.success) {
		throw new Error(
			`Unexpected Hetzner /v1/pricing response: ${parsed.error.issues
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; ")}`
		);
	}
	const { pricing } = parsed.data;
	const lines: PriceLines = {};
	const types = new Set(
		PLAN_LIST.filter((plan) => !isFlatPricePlan(plan.id)).flatMap(
			planServerTypes
		)
	);
	for (const type of pricing.server_types) {
		if (!types.has(type.name)) {
			continue;
		}
		for (const price of type.prices) {
			const base = `server_type:${type.name}:${price.location}`;
			if (price.price_hourly) {
				lines[`${base}:hourly`] = amount(price.price_hourly.net, base);
			}
			lines[`${base}:monthly`] = amount(price.price_monthly.net, base);
		}
	}
	for (const [kind, list] of [
		["floating_ip", pricing.floating_ips],
		["primary_ip", pricing.primary_ips],
	] as const) {
		for (const entry of list) {
			for (const price of entry.prices) {
				const line = `${kind}:${entry.type}:${price.location}:monthly`;
				lines[line] = amount(price.price_monthly.net, line);
			}
		}
	}
	lines["volume:gb_month"] = amount(
		pricing.volume.price_per_gb_month.net,
		"volume"
	);
	return { currency: pricing.currency.toUpperCase(), lines };
}

const price = (value: number) => {
	const text = String(value);
	return { gross: text, net: text };
};

/** Rebuild the pricing response the cost model reads from a price set. */
export function pricingFromPriceSet(set: PriceSet): HetznerPricingResponse {
	const serverTypes = new Map<
		string,
		Map<string, { hourly?: number; monthly?: number }>
	>();
	const ips = {
		floating_ip: new Map<string, Map<string, number>>(),
		primary_ip: new Map<string, Map<string, number>>(),
	};
	for (const [line, value] of Object.entries(set.lines)) {
		const [kind, name = "", location = "", period] = line.split(":");
		if (kind === "server_type") {
			const byLocation = serverTypes.get(name) ?? new Map();
			const entry = byLocation.get(location) ?? {};
			entry[period === "hourly" ? "hourly" : "monthly"] = value;
			byLocation.set(location, entry);
			serverTypes.set(name, byLocation);
		} else if (kind === "floating_ip" || kind === "primary_ip") {
			const byLocation = ips[kind].get(name) ?? new Map<string, number>();
			byLocation.set(location, value);
			ips[kind].set(name, byLocation);
		}
	}
	// A set without the volume line is refused by the sanity guard; 0 keeps
	// the rebuilt body valid.
	const volumeLine: number | undefined = set.lines["volume:gb_month"];
	const volumeGbMonth = volumeLine ?? 0;
	const ipList = (map: Map<string, Map<string, number>>) =>
		[...map].map(([type, byLocation]) => ({
			prices: [...byLocation].map(([location, monthly]) => ({
				location,
				price_monthly: price(monthly),
			})),
			type,
		}));
	return {
		pricing: {
			currency: set.currency,
			floating_ips: ipList(ips.floating_ip),
			primary_ips: ipList(ips.primary_ip),
			server_types: [...serverTypes].map(([name, byLocation]) => ({
				name,
				prices: [...byLocation].flatMap(([location, entry]) =>
					entry.monthly === undefined
						? []
						: [
								{
									location,
									...(entry.hourly === undefined
										? {}
										: { price_hourly: price(entry.hourly) }),
									price_monthly: price(entry.monthly),
								},
							]
				),
			})),
			volume: { price_per_gb_month: price(volumeGbMonth) },
		},
	};
}

/** Every line that changed, appeared or disappeared between two sets. */
export function diffPriceSets(
	previous: PriceSet | null,
	next: PriceSet
): LineChange[] {
	if (!previous) {
		return [];
	}
	const keys = new Set([
		...Object.keys(previous.lines),
		...Object.keys(next.lines),
	]);
	const changes: LineChange[] = [];
	for (const line of [...keys].sort()) {
		const oldAmount = previous.lines[line] ?? null;
		const newAmount = next.lines[line] ?? null;
		if (oldAmount !== newAmount) {
			changes.push({ line, newAmount, oldAmount });
		}
	}
	return changes;
}

/**
 * Why a fetched price set looks wrong against the last accepted one: the
 * currency changed, a line disappeared, or a line moved more than
 * {@link MAX_LINE_MOVE} at once. Empty = trusted.
 */
export function priceSetProblems(
	previous: PriceSet | null,
	next: PriceSet
): PriceSetProblem[] {
	if (!previous) {
		return [];
	}
	if (previous.currency !== next.currency) {
		return [
			{
				kind: "currency_changed",
				newCurrency: next.currency,
				oldCurrency: previous.currency,
			},
		];
	}
	const problems: PriceSetProblem[] = [];
	for (const [line, oldAmount] of Object.entries(previous.lines)) {
		const newAmount = next.lines[line];
		if (newAmount === undefined) {
			problems.push({ kind: "line_missing", line, oldAmount });
		} else if (
			oldAmount > 0 &&
			Math.abs(newAmount - oldAmount) / oldAmount > MAX_LINE_MOVE
		) {
			problems.push({ kind: "line_jump", line, newAmount, oldAmount });
		}
	}
	return problems;
}
