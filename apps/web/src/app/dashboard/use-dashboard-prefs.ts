"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
	type DashboardPrefs,
	DashboardPrefsStore,
	DEFAULT_PREFS,
	LEGACY_VIEW_STORAGE_KEY,
	PREFS_STORAGE_KEY,
} from "@/lib/dashboard-fleet";

let store: DashboardPrefsStore | null = null;

/** The one settings store of this browser tab (never made on the server). */
export function dashboardPrefsStore(): DashboardPrefsStore {
	if (!store) {
		let storage: Storage | null = null;
		try {
			storage = window.localStorage;
		} catch {
			// storage blocked: settings last for this visit only
		}
		store = new DashboardPrefsStore(storage);
	}
	return store;
}

const subscribe = (listener: () => void) =>
	dashboardPrefsStore().subscribe(listener);
const getSnapshot = () => dashboardPrefsStore().getSnapshot();
const getServerSnapshot = () => DEFAULT_PREFS;

/** Saved display settings: view, sort, grouping, pins, collapsed groups. */
export function useDashboardPrefs(): DashboardPrefs {
	const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
	useEffect(() => {
		const onStorage = (event: StorageEvent) => {
			if (
				event.key === null ||
				event.key === PREFS_STORAGE_KEY ||
				event.key === LEGACY_VIEW_STORAGE_KEY
			) {
				dashboardPrefsStore().reload();
			}
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);
	return prefs;
}
