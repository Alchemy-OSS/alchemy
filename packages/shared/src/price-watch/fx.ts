import { EUR_TO_USD_BUFFERED } from "../economics";

/**
 * The live EUR to USD rate: the ECB's daily euro foreign exchange
 * reference rates (public, no key), updated on working days around 16:00
 * CET. The XML holds `<Cube time='YYYY-MM-DD'>` with one
 * `<Cube currency='USD' rate='1.0894'/>` per currency.
 */
export const ECB_DAILY_RATES_URL =
	"https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

export interface FxRate {
	/** The ECB reference date (`YYYY-MM-DD`). */
	date: string;
	/** USD per EUR. */
	rate: number;
}

const USD_RATE = /currency=['"]USD['"]\s+rate=['"]([0-9]+(?:\.[0-9]+)?)['"]/;
const RATE_DATE = /time=['"](\d{4}-\d{2}-\d{2})['"]/;

/** Parse the ECB daily XML; throws when the USD rate or the date is missing. */
export function parseEcbUsdRate(xml: string): FxRate {
	const rate = Number(USD_RATE.exec(xml)?.[1]);
	const date = RATE_DATE.exec(xml)?.[1];
	if (!(date && Number.isFinite(rate) && rate > 0)) {
		throw new Error("The ECB reference rates have no USD rate");
	}
	return { date, rate };
}

/**
 * The rate costs are converted at: the higher of the live rate and the
 * buffered constant, so a falling euro never lowers our costs and a rising
 * one is never missed. Without any live rate, the buffered constant.
 */
export function costRate(live: number | null): number {
	return Math.max(live ?? 0, EUR_TO_USD_BUFFERED);
}

/** Whether the live rate is above the buffered constant (an alert by itself). */
export function fxAboveBuffer(live: number | null): boolean {
	return live !== null && live > EUR_TO_USD_BUFFERED;
}
