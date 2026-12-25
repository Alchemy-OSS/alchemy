"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import Loader from "@/components/loader";
import { authClient } from "@/lib/auth-client";
import { routes } from "@/lib/routes";
import { isSigningOut, useSignOutEnded } from "@/lib/sign-out";
import {
	forgetSignedIn,
	guardShowsPage,
	sessionCheckFailed,
	writeSignedInHint,
} from "@/lib/signed-in-hint";
import { useHydrated } from "@/lib/use-hydrated";
import { useSignedInHint } from "@/lib/use-session-likely";

/** How long to wait before a failed session check is tried again. */
const RECHECK_MS = 3000;

/**
 * Client-side auth gate. Redirects to `/login?next=<current url>` when there
 * is no session. A browser that was signed in on its last visit gets the
 * page while the session check is still pending, so the page's data loads
 * beside the check instead of one round trip after it. A check that failed
 * (the API is busy or restarting) is tried again: it never signs anyone out.
 * Wrap in <Suspense> (uses useSearchParams).
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
	const { data: session, error, isPending, refetch } = authClient.useSession();
	const hinted = useSignedInHint();
	const hydrated = useHydrated();
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const signedIn = Boolean(session);
	const checkFailed = sessionCheckFailed({ error, signedIn });

	useSignOutEnded();
	useEffect(() => {
		if (!checkFailed) {
			return;
		}
		const timer = setTimeout(() => refetch(), RECHECK_MS);
		return () => clearTimeout(timer);
	}, [checkFailed, refetch]);
	useEffect(() => {
		if (isPending || checkFailed) {
			return;
		}
		if (signedIn) {
			writeSignedInHint(true);
		} else if (!isSigningOut()) {
			forgetSignedIn();
			const qs = searchParams.toString();
			router.replace(routes.login(qs ? `${pathname}?${qs}` : pathname));
		}
	}, [checkFailed, isPending, signedIn, pathname, searchParams, router]);

	const showsPage = guardShowsPage({
		hinted,
		isPending: isPending || checkFailed,
		signedIn,
	});
	if (!(hydrated && showsPage)) {
		return <Loader />;
	}
	return <>{children}</>;
}
