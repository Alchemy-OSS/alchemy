import type { LocationId } from "@alchemy/shared/plans";
import { useEffect, useSyncExternalStore } from "react";

import { api } from "@/lib/api";
import type { BillingModeView } from "@/lib/plans";
import { type SignUpView, signUpView, waitlistLocation } from "@/lib/signups";

/** Matches the catalog route's `Cache-Control: max-age=60`. */
const CATALOG_TTL_MS = 60_000;

/** What the signed-out screen needs to know about sign-ups. */
export interface CatalogSignups {
	/** First open region, named by a paused-sign-up waitlist entry. */
	location: LocationId | null;
	/** Turnstile is configured, so the waitlist needs the web page. */
	needsWeb: boolean;
	view: SignUpView;
}

interface WakerLocationsCache {
	/** Undefined until the catalog has loaded once. */
	billingMode: BillingModeView | undefined;
	fetchedAt: number;
	inFlight: Promise<void> | null;
	/** Undefined until the catalog has loaded once. */
	locations: string[] | undefined;
	/** `features.offsiteBackups` (v4); false until loaded and on older APIs. */
	offsiteBackups: boolean;
	signups: CatalogSignups;
}

const cache: WakerLocationsCache = {
	billingMode: undefined,
	fetchedAt: 0,
	inFlight: null,
	locations: undefined,
	offsiteBackups: false,
	signups: { location: null, needsWeb: false, view: "checking" },
};
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getSnapshot(): string[] | undefined {
	return cache.locations;
}

function getOffsiteBackupsSnapshot(): boolean {
	return cache.offsiteBackups;
}

function getBillingModeSnapshot(): BillingModeView | undefined {
	return cache.billingMode;
}

function getSignupsSnapshot(): CatalogSignups {
	return cache.signups;
}

function notify(): void {
	for (const listener of listeners) {
		listener();
	}
}

/**
 * Fetch the catalog unless a fresh copy is cached (or `force`) or a fetch
 * is running.
 */
function refreshWakerLocations(force = false): Promise<void> {
	const fresh =
		cache.locations !== undefined &&
		Date.now() - cache.fetchedAt < CATALOG_TTL_MS;
	if (fresh && !force) {
		return Promise.resolve();
	}
	if (cache.inFlight) {
		return cache.inFlight;
	}
	cache.inFlight = (async () => {
		try {
			const catalog = await api.getCatalog();
			cache.locations = catalog?.wakerLocations ?? [];
			cache.billingMode = catalog?.billingMode ?? "subscription";
			cache.offsiteBackups = catalog?.features?.offsiteBackups === true;
			cache.signups = {
				location: waitlistLocation(catalog?.openLocations),
				needsWeb: Boolean(catalog?.features?.turnstileSiteKey),
				view: signUpView({
					failed: false,
					features: catalog?.features,
					loaded: true,
				}),
			};
			cache.fetchedAt = Date.now();
			notify();
		} catch {
			// Keep the last known list; an unknown list reads as "no waker".
			// A catalog never loaded shows the sign-up form (the API's 403 is
			// the backstop).
			if (cache.signups.view === "checking") {
				cache.signups = { ...cache.signups, view: "form" };
				notify();
			}
		} finally {
			cache.inFlight = null;
		}
	})();
	return cache.inFlight;
}

/**
 * Locations with a live waker VM (`CatalogResponse.wakerLocations`, F1),
 * shared across screens and refreshed at most once a minute. `undefined`
 * until the public catalog has loaded.
 */
export function useWakerLocations(): string[] | undefined {
	const locations = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
	useEffect(() => {
		refreshWakerLocations();
	}, []);
	return locations;
}

/**
 * The platform's public billing mode from the catalog (v3 U1: "free" shows
 * "Free during beta" instead of prices). `undefined` until it has loaded.
 */
export function useCatalogBillingMode(): BillingModeView | undefined {
	const mode = useSyncExternalStore(
		subscribe,
		getBillingModeSnapshot,
		getBillingModeSnapshot
	);
	useEffect(() => {
		refreshWakerLocations();
	}, []);
	return mode;
}

/**
 * Whether the platform offers offsite backups (`CatalogFeatures.offsiteBackups`,
 * v4). False until the catalog has loaded and on older APIs.
 */
export function useCatalogOffsiteBackups(): boolean {
	const enabled = useSyncExternalStore(
		subscribe,
		getOffsiteBackupsSnapshot,
		getOffsiteBackupsSnapshot
	);
	useEffect(() => {
		refreshWakerLocations();
	}, []);
	return enabled;
}

/**
 * Sign-ups as the catalog reports them (`features.signupsPaused`): the
 * form, the waitlist while paused, or "checking" until the first load.
 */
export function useCatalogSignups(): CatalogSignups {
	const signups = useSyncExternalStore(
		subscribe,
		getSignupsSnapshot,
		getSignupsSnapshot
	);
	useEffect(() => {
		refreshWakerLocations();
	}, []);
	return signups;
}

/**
 * Re-read the catalog now (a sign-up came back 403): when sign-ups are
 * paused the waitlist replaces the form. Resolves to the new view.
 */
export async function recheckSignups(): Promise<SignUpView> {
	await refreshWakerLocations(true);
	return cache.signups.view;
}

/** The API said `signups_paused`: show the waitlist without a round trip. */
export function markSignupsPaused(): void {
	cache.signups = { ...cache.signups, view: "paused" };
	notify();
}
