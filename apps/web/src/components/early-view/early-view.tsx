"use client";

import { type ReactNode, useSyncExternalStore } from "react";

import { EarlyRequests } from "@/components/early-requests";
import { earlyViewShown, onEarlyViewChange } from "@/lib/early-view";

import { EARLY_MARKUP, type EarlyPage } from "./markup";
import { EARLY_VIEW, EARLY_VIEW_ID } from "./script";

const onServer = (): boolean => true;

/**
 * Around a page that shows the visitor's servers. Its HTML asks for them
 * before any script has loaded (EarlyRequests) and shows them over the
 * loading page as soon as they are there. The page calls `useEndEarlyView`
 * to take over.
 *
 * The empty element is in the server's HTML only: React leaves what the
 * inline script has put into it alone and drops it when it is not in use, as
 * on a page opened by a link in the app.
 */
export function EarlyView({
	children,
	page,
}: {
	children: ReactNode;
	page: EarlyPage;
}) {
	const present = useSyncExternalStore(
		onEarlyViewChange,
		earlyViewShown,
		onServer
	);
	return (
		<div className="relative flex min-w-0 flex-1 flex-col">
			{present ? (
				<div
					className="absolute inset-x-0 top-0 z-30 min-h-full bg-background"
					// biome-ignore lint/security/noDangerouslySetInnerHtml: a constant of this app, nothing from the page goes in.
					dangerouslySetInnerHTML={{ __html: EARLY_MARKUP[page] }}
					hidden
					id={EARLY_VIEW_ID}
					suppressHydrationWarning
				/>
			) : null}
			<EarlyRequests then={EARLY_VIEW} />
			{children}
		</div>
	);
}
