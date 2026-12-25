"use client";

import { useSyncExternalStore } from "react";

import { authClient } from "@/lib/auth-client";
import {
	guardShowsPage,
	readSignedInHint,
	sessionCheckFailed,
} from "@/lib/signed-in-hint";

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
