/**
 * What one sale costs us besides Hetzner: Polar's merchant-of-record fee
 * and, since pricing v3, every fee of a monthly sale in the worst case.
 * The margin gate (`economics.ts`) prices against these.
 */

/**
 * Polar's merchant-of-record fee per transaction (Starter plan, read on
 * polar.sh/docs/merchant-of-record/fees on 2026-12-04): 5% + 50¢, plus
 * 1.5% for a card issued outside the US. Polar takes the percentage of
 * the total the customer pays, tax included, while our prices exclude
 * tax, so the margin gate assumes the highest sales tax Polar collects
 * for a customer: 27% (Hungary's VAT, the highest in the EU).
 */
export const POLAR_FEE = {
	basePct: 0.05,
	fixedCents: 50,
	internationalCardPct: 0.015,
	/** Highest tax rate on an invoice (EU VAT tops out at 27%). */
	maxTaxRate: 0.27,
} as const;

/**
 * Polar's fee on one invoice of `priceCents` (excluding tax) in the worst
 * case: a card issued outside the US and the highest tax rate, so
 * (5% + 1.5%) × 1.27 = 8.255% of our price, plus 50¢.
 */
export function polarFeeCents(priceCents: number): number {
	const pct = POLAR_FEE.basePct + POLAR_FEE.internationalCardPct;
	return priceCents * (1 + POLAR_FEE.maxTaxRate) * pct + POLAR_FEE.fixedCents;
}

/**
 * Every cost of one monthly sale in the worst case (pricing v3; Polar's
 * fee and payout docs, read 2026-12-10):
 * - Polar Starter 5% + 50¢ per payment, plus 1.5% for a non-US card
 *   (assumed for every card);
 * - Polar takes its percentage from the total including tax, so it is
 *   grossed up by the highest EU VAT, 27% (Hungary). Prices are always
 *   tax-exclusive (`POLAR_TAX_BEHAVIOR`), so VAT itself is added on top;
 * - payouts and currency conversion about 1.5% (the fixed $2 per active
 *   month and 25¢ per payout are covered by the $3 account minimum);
 * - a 1% reserve for refunds (Polar keeps its fee) and disputes ($15 each);
 * - the Hetzner bill is in EUR, paid by card: server costs × 1.02.
 *
 * Those come to 10.755% of the price, rounded up to 10.8% here.
 */
export const WORST_CASE_SALE_FEES = {
	components: {
		disputeRefundReservePct: 0.01,
		nonUsCardPct: 0.015,
		payoutFxPct: 0.015,
		polarPct: 0.05,
		vatGrossUp: 1.27,
	},
	costMarkup: 1.02,
	fixedCents: 50,
	pct: 0.108,
} as const;

/** The fee share of a price that {@link WORST_CASE_SALE_FEES} components add up to. */
export function worstCaseFeePct(
	components: typeof WORST_CASE_SALE_FEES.components = WORST_CASE_SALE_FEES.components
): number {
	return (
		(components.polarPct + components.nonUsCardPct) * components.vatGrossUp +
		components.payoutFxPct +
		components.disputeRefundReservePct
	);
}

/** Every fee of one sale of `priceCents` in the worst case ({@link WORST_CASE_SALE_FEES}). */
export function saleFeeCents(priceCents: number): number {
	return (
		priceCents * WORST_CASE_SALE_FEES.pct + WORST_CASE_SALE_FEES.fixedCents
	);
}

/**
 * Pricing v3: the profit share of a monthly cap in the worst case,
 * (price − {@link saleFeeCents} − cost × the card FX markup) / price, with
 * the cost at the spot EUR→USD rate. Below 0 a sale loses money;
 * −Infinity for a non-positive price.
 */
export function capMargin(priceCents: number, spotCostCents: number): number {
	return priceCents > 0
		? (priceCents -
				saleFeeCents(priceCents) -
				spotCostCents * WORST_CASE_SALE_FEES.costMarkup) /
				priceCents
		: Number.NEGATIVE_INFINITY;
}

/** The lowest price whose {@link capMargin} on `spotCostCents` is `margin`. */
export function capPriceFor(spotCostCents: number, margin: number): number {
	return (
		(spotCostCents * WORST_CASE_SALE_FEES.costMarkup +
			WORST_CASE_SALE_FEES.fixedCents) /
		(1 - WORST_CASE_SALE_FEES.pct - margin)
	);
}
