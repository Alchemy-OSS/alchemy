import type { Metadata } from "next";
import { Suspense } from "react";

import SignInForm from "@/components/sign-in-form";
import { NO_INDEX } from "@/lib/site";
import { LoginView } from "./login-view";

export const metadata: Metadata = {
	robots: NO_INDEX,
	title: "Sign in",
};

/**
 * The address (`?next=`) is only known in the browser, so the page's HTML
 * holds the form as it is without one: the heading shows before the scripts
 * have loaded (#56).
 */
export default function LoginPage() {
	return (
		<Suspense fallback={<SignInForm />}>
			<LoginView />
		</Suspense>
	);
}
