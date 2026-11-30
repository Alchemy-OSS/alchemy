"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import SignInForm from "@/components/sign-in-form";
import { authClient } from "@/lib/auth-client";
import { routes, safeNextPath } from "@/lib/routes";

/** `/login`: sign in. Creating an account has its own page, `/signup`. */
export function LoginView() {
	const searchParams = useSearchParams();
	const router = useRouter();
	const rawNext = searchParams.get("next");
	const next = safeNextPath(rawNext);
	const signUpHref = routes.signup(rawNext ? next : undefined);
	// Old links to the combined page: `/login?mode=sign-up`.
	const wantsSignUp = searchParams.get("mode") === "sign-up";
	const { data: session, isPending } = authClient.useSession();

	useEffect(() => {
		if (!isPending && session) {
			router.replace(next);
			return;
		}
		if (wantsSignUp) {
			router.replace(signUpHref);
		}
	}, [isPending, session, next, router, wantsSignUp, signUpHref]);

	return (
		<SignInForm
			continuing={Boolean(rawNext)}
			redirectTo={next}
			signUpHref={signUpHref}
		/>
	);
}
