"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";
import { routes, safeNextPath } from "@/lib/routes";

/** `/signup`: create an account. Signing in is `/login`. */
export function SignUpView() {
	const searchParams = useSearchParams();
	const router = useRouter();
	const rawNext = searchParams.get("next");
	const next = safeNextPath(rawNext);
	const { data: session, isPending } = authClient.useSession();

	useEffect(() => {
		if (!isPending && session) {
			router.replace(next);
		}
	}, [isPending, session, next, router]);

	return (
		<SignUpForm
			redirectTo={next}
			signInHref={routes.login(rawNext ? next : undefined)}
		/>
	);
}
