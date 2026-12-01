"use client";

import type { CatalogFeatures } from "@alchemy/shared/api";
import {
	catalogPricesStamp,
	currentCatalogPrices,
	type InstalledCatalogPrices,
	installCatalogPrices,
	subscribeCatalogPrices,
} from "@alchemy/shared/catalog-prices";
import type { LocationId } from "@alchemy/shared/plans";
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

/** Fetch the catalog and install its live prices and sale pauses. */
async function fetchCatalog() {
	const catalog = await api.catalog();
	installCatalogPrices(catalog);
	return catalog;
}

/**
 * The public catalog (games, plans, locations, billing mode), cached for
 * 5 min. Loading it installs the live price book and sale pauses, so the
 * shared plan and add-on tables carry the API's current prices.
 */
export function useCatalog() {
	return useQuery({
		queryFn: fetchCatalog,
		queryKey: queryKeys.catalog,
		staleTime: 5 * 60_000,
	});
}

/**
 * The installed price book and sale pauses; re-renders when a catalog
 * load changes them. Views that show a price or a "temporarily
 * unavailable" state call it (it also loads the catalog).
 */
export function useLivePrices(): InstalledCatalogPrices {
	useCatalog();
	useSyncExternalStore(
		subscribeCatalogPrices,
		catalogPricesStamp,
		catalogPricesStamp
	);
	return currentCatalogPrices();
}

/**
 * Whether Polar billing is on for this deployment. Free deployments
 * (`BILLING_MODE=disabled`) have no Polar customer or portal, so billing UI is hidden.
 */
export function useBillingEnabled(): boolean {
	const catalog = useCatalog();
	return catalog.data !== undefined && catalog.data.billingMode !== "free";
}

/** Whether a wake-on-connect responder serves `location` (F1). */
export function useWakerAvailable(location: LocationId): boolean {
	const catalog = useCatalog();
	return catalog.data?.wakerLocations?.includes(location) ?? false;
}

/**
 * Live plan stock (v5 B3). Older APIs answer 404 and failures leave `data`
 * undefined: the wizard then treats every open pair as in stock and the
 * API's 409 `capacity_unavailable` is the backstop.
 */
export function usePlanAvailability() {
	return useQuery({
		queryFn: api.planAvailability,
		queryKey: queryKeys.planAvailability,
		retry: false,
		staleTime: 60_000,
	});
}

/** Every v4 platform service off: what older APIs (no `features`) imply. */
export const NO_FEATURES: CatalogFeatures = {
	curseforge: false,
	dnsZone: null,
	offsiteBackups: false,
	publicStatus: false,
	sftp: false,
	trial: false,
	turnstileSiteKey: null,
	vanityDomains: false,
};

/** Optional platform services (v4 `CatalogFeatures`); all off until the catalog loads. */
export function useFeatures(): CatalogFeatures {
	const catalog = useCatalog();
	return catalog.data?.features ?? NO_FEATURES;
}

/**
 * The signed-in user's account (v4 `GET /api/account`). Older APIs answer
 * 404, which leaves `data` undefined (no admin link, no trial).
 */
export function useAccount(enabled = true) {
	return useQuery({
		enabled,
		queryFn: api.account.get,
		queryKey: queryKeys.account,
		retry: false,
		staleTime: 60_000,
	});
}
