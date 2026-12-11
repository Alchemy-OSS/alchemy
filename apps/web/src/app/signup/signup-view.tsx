"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { SignupsPaused } from "@/components/auth/signups-paused";
import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";
import { routes, safeNextPath } from "@/lib/routes";
import { signUpPage } from "@/lib/sign-up-page";
import { useCatalog } from "@/lib/use-billing";

/**
 * `/signup`: create an account, or join the waitlist while sign-ups are
 * paused (`SIGNUPS_PAUSED` on the API). Signing in is `/login`.
 */
export function SignUpView() {
	const searchParams = useSearchParams();
	const router = useRouter();
	const rawNext = searchParams.get("next");
	const next = safeNextPath(rawNext);
	const { data: session, isPending } = authClient.useSession();
	const page = signUpPage(useCatalog());
	const signInHref = routes.login(rawNext ? next : undefined);

	useEffect(() => {
		if (!isPending && session) {
			router.replace(next);
		}
	}, [isPending, session, next, router]);

	if (page === "paused") {
		return <SignupsPaused signInHref={signInHref} />;
	}
	return (
		<SignUpForm
			checking={page === "checking"}
			redirectTo={next}
			signInHref={signInHref}
		/>
	);
}
