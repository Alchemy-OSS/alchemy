"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Back and Forward can bring a page back from the browser's back-forward
 * cache exactly as it was left, with the state it held then: a server
 * stopped, a switch flipped or a backup kept since then on another page or
 * tab would still show its old state. When a page comes back that way, every
 * query on it is fetched again and the server-rendered parts are refreshed,
 * so what is on screen matches the account. Filters, sorts and tabs are in
 * the address (lib/use-url-param.ts) and need nothing here.
 */
export function PageResync() {
	const queryClient = useQueryClient();
	const router = useRouter();
	useEffect(() => {
		const onShow = (event: PageTransitionEvent) => {
			if (!event.persisted) {
				return;
			}
			queryClient.invalidateQueries();
			router.refresh();
		};
		window.addEventListener("pageshow", onShow);
		return () => window.removeEventListener("pageshow", onShow);
	}, [queryClient, router]);
	return null;
}
