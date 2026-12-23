"use client";

import { isValidTimeZone } from "@alchemy/shared/schedules";
import { useCallback, useSyncExternalStore } from "react";

import { formatDateTime } from "@/lib/panel/format";
import { browserTimeZone } from "@/lib/time-zone";

/**
 * The zone times are shown in: the one picked in the account preferences,
 * or the browser's (Auto). The account holds the choice; this browser keeps
 * a copy so the first paint already has it.
 */
export const TIME_ZONE_CHOICE_KEY = "alchemy:time-zone";

type ChoiceStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

function browserStorage(): ChoiceStorage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

/** The zone picked by hand, or null for Auto. */
export function readTimeZoneChoice(
	storage: ChoiceStorage | null = browserStorage()
): string | null {
	try {
		const saved = storage?.getItem(TIME_ZONE_CHOICE_KEY);
		return saved && isValidTimeZone(saved) ? saved : null;
	} catch {
		return null;
	}
}

const listeners = new Set<() => void>();
/** Kept so a render does not build a formatter to ask for the zone. */
let current: string | null = null;
let detected: string | null = null;

function refresh(): void {
	const browser = browserTimeZone();
	const next = readTimeZoneChoice() ?? browser;
	if (next === current && browser === detected) {
		return;
	}
	current = next;
	detected = browser;
	for (const listener of listeners) {
		listener();
	}
}

/** Keep a choice in this browser; null = Auto. */
export function saveTimeZoneChoice(
	choice: string | null,
	storage: ChoiceStorage | null = browserStorage()
): void {
	try {
		if (choice === null) {
			storage?.removeItem(TIME_ZONE_CHOICE_KEY);
		} else {
			storage?.setItem(TIME_ZONE_CHOICE_KEY, choice);
		}
	} catch {
		// storage unavailable: this browser stays on Auto
	}
	refresh();
}

/**
 * Nothing tells a page that the computer changed zone, so look again when
 * the reader comes back to it. `storage` covers a choice made in another tab.
 */
function subscribe(listener: () => void): () => void {
	if (listeners.size === 0) {
		window.addEventListener("focus", refresh);
		window.addEventListener("pageshow", refresh);
		window.addEventListener("storage", refresh);
		document.addEventListener("visibilitychange", refresh);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) {
			window.removeEventListener("focus", refresh);
			window.removeEventListener("pageshow", refresh);
			window.removeEventListener("storage", refresh);
			document.removeEventListener("visibilitychange", refresh);
			// Changes go unseen from here on: the next reader looks again.
			current = null;
			detected = null;
		}
	};
}

function snapshot(): string {
	current ??= readTimeZoneChoice() ?? browserTimeZone();
	return current;
}

function detectedSnapshot(): string {
	detected ??= browserTimeZone();
	return detected;
}

const serverSnapshot = () => "UTC";

/** The zone to show times in, right now. */
export function useViewerTimeZone(): string {
	return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** The browser's own zone, whatever is picked: what Auto stands for. */
export function useDetectedTimeZone(): string {
	return useSyncExternalStore(subscribe, detectedSnapshot, serverSnapshot);
}

/** `formatDateTime` in the reader's zone. */
export function useFormatDateTime(): (value: number | string | null) => string {
	const timeZone = useViewerTimeZone();
	return useCallback(
		(value: number | string | null) => formatDateTime(value, timeZone),
		[timeZone]
	);
}
