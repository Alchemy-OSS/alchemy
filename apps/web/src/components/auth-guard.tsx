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
	writeSignedInHint,
} from "@/lib/signed-in-hint";
import { useHydrated } from "@/lib/use-hydrated";
import { useSignedInHint } from "@/lib/use-session-likely";

/**
 * Client-side auth gate. Redirects to `/login?next=<current url>` when there
 * is no session. A browser that was signed in on its last visit gets the
 * page while the session check is still pending, so the page's data loads
 * beside the check instead of one round trip after it.
 * Wrap in <Suspense> (uses useSearchParams).
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
	const { data: session, isPending } = authClient.useSession();
	const hinted = useSignedInHint();
	const hydrated = useHydrated();
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const signedIn = Boolean(session);

	useSignOutEnded();
	useEffect(() => {
		if (isPending) {
			return;
		}
		if (signedIn) {
			writeSignedInHint(true);
		} else if (!isSigningOut()) {
			forgetSignedIn();
			const qs = searchParams.toString();
			router.replace(routes.login(qs ? `${pathname}?${qs}` : pathname));
		}
	}, [isPending, signedIn, pathname, searchParams, router]);

	if (!(hydrated && guardShowsPage({ hinted, isPending, signedIn }))) {
		return <Loader />;
	}
	return <>{children}</>;
}
