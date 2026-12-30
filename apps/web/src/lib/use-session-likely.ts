"use client";

import { useEffect, useSyncExternalStore } from "react";

import { authClient } from "@/lib/auth-client";
import {
	guardShowsPage,
	readSignedInHint,
	sessionCheckFailed,
} from "@/lib/signed-in-hint";

/** How long to wait before a failed session check is tried again. */
const RECHECK_MS = 3000;

const subscribe = () => () => undefined;
const readHint = () => readSignedInHint();
const noHint = () => false;

/** Whether this browser was signed in on its last visit (false on the server). */
export function useSignedInHint(): boolean {
	return useSyncExternalStore(subscribe, readHint, noHint);
}

/**
 * Whether the signed-in user's own data is worth asking for now: the session
 * is confirmed, or the check is still on its way (or failed, and is tried
 * again) in a browser that was signed in last time. Then the request runs
 * beside the session check instead of one round trip after it. The API checks
 * the session on the request itself; a wrong guess only costs a 401.
 */
export function useSessionLikely(): boolean {
	const { data: session, error, isPending } = authClient.useSession();
	const hinted = useSignedInHint();
	const signedIn = Boolean(session);
	return guardShowsPage({
		hinted,
		isPending: isPending || sessionCheckFailed({ error, signedIn }),
		signedIn,
	});
}

/**
 * Tries a failed session check again (the API was busy or restarting) until
 * it has an answer, and says whether the last one failed. For the pages of
 * the signed-in app: without it, one failure leaves them without the account
 * menu and "Jump to".
 */
export function useSessionRecheck(): boolean {
	const { data: session, error, refetch } = authClient.useSession();
	const checkFailed = sessionCheckFailed({ error, signedIn: Boolean(session) });
	useEffect(() => {
		if (!checkFailed) {
			return;
		}
		const timer = setTimeout(() => refetch(), RECHECK_MS);
		return () => clearTimeout(timer);
	}, [checkFailed, refetch]);
	return checkFailed;
}
