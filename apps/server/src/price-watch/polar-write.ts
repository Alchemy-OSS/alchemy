import type { PolarCatalogApi } from "./polar-sync";

/**
 * Security PW2: the switch on every Polar write of the price watch
 * (creating products and meters, replacing a product's prices, moving a
 * subscription to a new price). It is on only when the variable is exactly
 * "1"; everywhere else the price watch reads Polar and writes nothing:
 *
 * - products and meters are made by hand and mapped in `POLAR_PRODUCTS`;
 * - a repriced version stays pending, and its items stay paused, until an
 *   operator turns the switch on;
 * - a customer whose price notice was sent keeps the old price.
 */
export const PRICE_WATCH_POLAR_WRITE_ENV = "PRICE_WATCH_POLAR_WRITE";

/** Stored on a held version or notice; also the text of a refused write. */
export const POLAR_WRITE_OFF = `${PRICE_WATCH_POLAR_WRITE_ENV} is off: the price watch changes nothing in Polar`;

const refuse = (call: string) => (): Promise<never> =>
	Promise.reject(new Error(`${POLAR_WRITE_OFF} (${call} refused)`));

/**
 * `api` as the price watch may use it: unchanged when writes are on,
 * otherwise with every write refused before it reaches Polar. Each method
 * is listed, so a new one cannot be added without deciding its side here.
 */
export function gatePolarWrites(
	api: PolarCatalogApi,
	write: boolean
): PolarCatalogApi {
	if (write) {
		return api;
	}
	return {
		createMeter: refuse("createMeter"),
		createProduct: refuse("createProduct"),
		getProductPrices: (productId) => api.getProductPrices(productId),
		moveToCurrentPrice: refuse("moveToCurrentPrice"),
		replaceProductPrices: refuse("replaceProductPrices"),
		subscriptionPeriodEnd: (subscriptionId) =>
			api.subscriptionPeriodEnd(subscriptionId),
	};
}
