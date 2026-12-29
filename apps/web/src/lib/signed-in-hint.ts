import { forgetShapes } from "skullet";

import { dropEarlyResponses } from "@/lib/early-responses";
import { clearPlanHints } from "@/lib/panel/plan-hint";

/**
 * Remembers that this browser was signed in on its last visit. It is a
 * speed hint, never a credential: it only decides whether a guarded page
 * starts loading its data while the session check is still on its way. The
 * API checks the session on every request either way.
 */
export const SIGNED_IN_HINT_KEY = "alchemy:signed-in";

type HintStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

function browserStorage(): HintStorage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

export function readSignedInHint(
	storage: HintStorage | null = browserStorage()
): boolean {
	try {
		return storage?.getItem(SIGNED_IN_HINT_KEY) === "1";
	} catch {
		return false;
	}
}

export function writeSignedInHint(
	signedIn: boolean,
	storage: HintStorage | null = browserStorage()
): void {
	try {
		if (signedIn) {
			storage?.setItem(SIGNED_IN_HINT_KEY, "1");
		} else {
			storage?.removeItem(SIGNED_IN_HINT_KEY);
		}
	} catch {
		// storage unavailable: guarded pages just wait for the session check
	}
}

/**
 * Signed out: drop the hint, what this browser remembered of the user's
 * servers and the loading shapes Skullet traced from their pages.
 */
export function forgetSignedIn(): void {
	writeSignedInHint(false);
	dropEarlyResponses();
	clearPlanHints();
	forgetShapes();
}

/**
 * Whether the session check itself failed: the API was busy, restarting or
 * out of reach. That says nothing about the user, so it is never read as
 * "signed out". The API answers a signed-out browser with an empty session,
 * and an ended one with a 401.
 */
export function sessionCheckFailed(state: {
	error: { status?: number } | null;
	signedIn: boolean;
}): boolean {
	return !state.signedIn && state.error !== null && state.error.status !== 401;
}

/**
 * What an auth guard shows: the page once the session is confirmed, and also
 * while the check is pending for a browser that was signed in last time, so
 * the page's own requests run beside the check instead of after it. A
 * finished check without a session never shows the page.
 */
export function guardShowsPage(state: {
	hinted: boolean;
	isPending: boolean;
	signedIn: boolean;
}): boolean {
	return state.signedIn || (state.isPending && state.hinted);
}
