import type { FetchOutcome } from "@alchemy/shared/price-watch/evaluate";
import {
	ECB_DAILY_RATES_URL,
	type FxRate,
	parseEcbUsdRate,
} from "@alchemy/shared/price-watch/fx";

import type { HetznerReader } from "../lib/hetzner-api";
import { errorMessage } from "../lib/logger";

/**
 * The two price watch inputs. Both return a failure instead of throwing:
 * a failed read never changes a price or pauses a sale by itself.
 */

const ECB_TIMEOUT_MS = 15_000;
/** The ECB answer is a few kilobytes; anything larger is not the rates file. */
const ECB_MAX_BYTES = 256 * 1024;

/**
 * `GET /v1/pricing` through the shared Hetzner reader, so the request
 * counts against (and updates) the customer project's request budget. A
 * budget below its reserve skips the read: wakes come first.
 */
export async function fetchHetznerPricing(hetzner: {
	budget: { admittedActions: () => readonly string[] | null };
	reader: Pick<HetznerReader, "get">;
}): Promise<FetchOutcome<unknown>> {
	if (hetzner.budget.admittedActions() !== null) {
		return {
			error:
				"The Hetzner request budget is below its reserve; wakes come first",
			ok: false,
		};
	}
	try {
		return { ok: true, value: await hetzner.reader.get("/pricing") };
	} catch (error) {
		return { error: errorMessage(error), ok: false };
	}
}

/** The live EUR to USD rate from the ECB daily reference rates. */
export async function fetchEcbRate(
	fetchImpl: typeof fetch = fetch
): Promise<FetchOutcome<FxRate>> {
	try {
		const response = await fetchImpl(ECB_DAILY_RATES_URL, {
			headers: { Accept: "application/xml, text/xml" },
			signal: AbortSignal.timeout(ECB_TIMEOUT_MS),
		});
		if (!response.ok) {
			await response.body?.cancel().catch(() => undefined);
			return { error: `The ECB answered ${response.status}`, ok: false };
		}
		const text = await response.text();
		if (text.length > ECB_MAX_BYTES) {
			return { error: "The ECB answer is too large", ok: false };
		}
		return { ok: true, value: parseEcbUsdRate(text) };
	} catch (error) {
		return { error: errorMessage(error), ok: false };
	}
}
