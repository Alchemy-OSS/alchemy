"use client";

import { useSyncExternalStore } from "react";

import { EARLY_REQUESTS } from "@/lib/early-requests";

const never = () => () => undefined;
const inBrowser = (): boolean => false;
const onServer = (): boolean => true;

/**
 * Put it first on a page that shows the visitor's servers: it is in the HTML
 * and asks for them before any script has loaded. A page opened by a link in
 * the app does not need it: there the scripts are running already. `then` is
 * script text that uses the answers.
 */
export function EarlyRequests({ then }: { then: string }) {
	const fromServer = useSyncExternalStore(never, inBrowser, onServer);
	return fromServer ? (
		<script
			// biome-ignore lint/security/noDangerouslySetInnerHtml: a constant of this app, nothing from the page goes in.
			dangerouslySetInnerHTML={{ __html: `${EARLY_REQUESTS};${then}` }}
		/>
	) : null;
}
