"use client";

import { useSyncExternalStore } from "react";

import { SIGNED_OUT_REDIRECT } from "@/lib/signed-out-redirect";

const never = () => () => undefined;
const inBrowser = (): boolean => false;
const onServer = (): boolean => true;

/**
 * Put it before the `<Suspense>` of an `<AuthGuard>`: it is in the HTML and
 * sends a signed-out visitor to the sign-in page before any script has
 * loaded. A page opened by a link in the app does not need it: there the
 * session is known.
 */
export function SignedOutRedirect() {
	const fromServer = useSyncExternalStore(never, inBrowser, onServer);
	return fromServer ? (
		<script
			// biome-ignore lint/security/noDangerouslySetInnerHtml: a constant of this app, nothing from the page goes in.
			dangerouslySetInnerHTML={{ __html: SIGNED_OUT_REDIRECT }}
		/>
	) : null;
}
