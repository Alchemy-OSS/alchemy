import { useQueryClient } from "@tanstack/react-query";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { routes } from "@/lib/routes";
import { forgetSignedIn } from "@/lib/signed-in-hint";
import { saveTimeZoneChoice } from "@/lib/viewer-time-zone";

const SIGN_OUT_ERROR = "Could not sign you out. Please try again.";

/**
 * Signing out on purpose ends on the home page. Pages that need a session
 * send a visitor without one to sign in, and they notice the missing session
 * before the home page has loaded, so they ask here first.
 */
let leaving = false;

export function isSigningOut(): boolean {
	return leaving;
}

/**
 * For a page that sends visitors without a session to sign in: opening one
 * ends the last sign-out, so coming back after it does ask to sign in. Call
 * it before the effect that redirects.
 */
export function useSignOutEnded(): void {
	useEffect(() => {
		leaving = false;
	}, []);
}

/** Sign out of this browser, then show `to`; a failure stays and says so. */
export function useSignOut(to: Route = routes.home): () => Promise<void> {
	const queryClient = useQueryClient();
	const router = useRouter();
	return useCallback(async () => {
		leaving = true;
		try {
			const { error } = await authClient.signOut();
			if (error) {
				throw new Error(error.message);
			}
		} catch {
			leaving = false;
			toast.error(SIGN_OUT_ERROR);
			return;
		}
		queryClient.clear();
		forgetSignedIn();
		// Theirs, not the next person's at this browser.
		saveTimeZoneChoice(null);
		router.push(to);
	}, [queryClient, router, to]);
}
