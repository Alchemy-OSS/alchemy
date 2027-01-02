/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { CREDITS_CONFIG } from "@alchemy/shared/credits-config";
import type { AutoTopUpDto } from "@alchemy/shared/credits-top-up";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { ApiRequestError } from "@/lib/api-request";

import { AutoTopUpCard } from "./auto-top-up-card";
import { walletQueryKeys } from "./wallet-api";

const SAVED: AutoTopUpDto = {
	available: true,
	enabled: false,
	lastTopUpAt: null,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	pausedReason: null,
	spentCents: 0,
	thresholdCredits: 200,
};
const PACKS = { packs: [...CREDITS_CONFIG.packs] };

/** The apostrophe of "Couldn't" is escaped in the markup. */
const LOAD_ERROR = "load your auto top-up settings: The API is busy.";
const RETRY = "Try again";
const FORM = "Add credits automatically";

type Key = (typeof walletQueryKeys)["autoTopUp" | "packs"];

/** A page's query client; a failed read stays failed when the card renders. */
function pageClient(): QueryClient {
	return new QueryClient({
		defaultOptions: { queries: { retry: false, retryOnMount: false } },
	});
}

function loads(client: QueryClient, queryKey: Key, data: unknown) {
	return client.prefetchQuery({
		queryFn: () => Promise.resolve(data),
		queryKey,
	});
}

function fails(client: QueryClient, queryKey: Key) {
	return client.prefetchQuery({
		queryFn: () =>
			Promise.reject(new ApiRequestError(503, "busy", "The API is busy.")),
		queryKey,
	});
}

function card(client: QueryClient): string {
	return renderToStaticMarkup(
		<QueryClientProvider client={client}>
			<AutoTopUpCard />
		</QueryClientProvider>
	);
}

describe("auto top-up that could not be loaded (#239)", () => {
	test("says so and offers a retry, then shows the settings", async () => {
		const client = pageClient();
		await loads(client, walletQueryKeys.packs, PACKS);
		await fails(client, walletQueryKeys.autoTopUp);
		const failed = card(client);
		expect(failed).toContain(LOAD_ERROR);
		expect(failed).toContain(RETRY);
		expect(failed).not.toContain(FORM);

		await loads(client, walletQueryKeys.autoTopUp, SAVED);
		const loaded = card(client);
		expect(loaded).toContain(FORM);
		expect(loaded).not.toContain(RETRY);
	});

	test("credit packs that failed to load count too", async () => {
		const client = pageClient();
		await loads(client, walletQueryKeys.autoTopUp, SAVED);
		await fails(client, walletQueryKeys.packs);
		const failed = card(client);
		expect(failed).toContain(LOAD_ERROR);
		expect(failed).toContain(RETRY);
	});

	test("the card stays hidden where auto top-up is not offered", async () => {
		const client = pageClient();
		await loads(client, walletQueryKeys.packs, PACKS);
		await loads(client, walletQueryKeys.autoTopUp, {
			...SAVED,
			available: false,
		});
		expect(card(client)).toBe("");
	});
});
