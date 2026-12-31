"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import SignInForm from "@/components/sign-in-form";
import { authClient } from "@/lib/auth-client";
import { routes, safeNextPath } from "@/lib/routes";
import { writeSignedInHint } from "@/lib/signed-in-hint";
import { readLinkError } from "@/lib/verify-email";

/** Tells the page its address, which only the browser knows. */
function AddressReader({ onRead }: { onRead: (search: string) => void }) {
	const search = useSearchParams().toString();
	useEffect(() => {
		onRead(search);
	}, [onRead, search]);
	return null;
}

/**
 * `/login`: sign in. Creating an account has its own page, `/signup`.
 *
 * The form is in the page's HTML, before the address (`?next=`) is known, so
 * the heading shows before the scripts have loaded (#56). It stays the same
 * form once the address is there: a second one would lose what was typed.
 */
export function LoginView() {
	const router = useRouter();
	const [search, setSearch] = useState<string | null>(null);
	const searchParams = new URLSearchParams(search ?? "");
	const known = search !== null;
	const rawNext = searchParams.get("next");
	const { failed: linkFailed, next } = readLinkError(safeNextPath(rawNext));
	const signUpHref = routes.signup(rawNext ? next : undefined);
	// Old links to the combined page: `/login?mode=sign-up`.
	const wantsSignUp = searchParams.get("mode") === "sign-up";
	const { data: session, isPending } = authClient.useSession();

	useEffect(() => {
		if (!known) {
			return;
		}
		if (!isPending && session) {
			// Or a reload of that page would send the visitor back here.
			writeSignedInHint(true);
			router.replace(next);
			return;
		}
		if (wantsSignUp) {
			router.replace(signUpHref);
		}
	}, [isPending, known, session, next, router, wantsSignUp, signUpHref]);

	return (
		<>
			<Suspense fallback={null}>
				<AddressReader onRead={setSearch} />
			</Suspense>
			<SignInForm
				continuing={Boolean(rawNext)}
				linkFailed={linkFailed}
				redirectTo={next}
				signUpHref={signUpHref}
			/>
		</>
	);
}
