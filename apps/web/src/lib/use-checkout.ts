"use client";

import type { CheckoutResponse } from "@alchemy/shared/api";
import {
	type QueryClient,
	type UseMutationOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

interface CheckoutDeps {
	checkout: (serverId: string) => Promise<CheckoutResponse>;
	navigate: (url: string) => void;
}

const browserDeps: CheckoutDeps = {
	checkout: (serverId) => api.checkout(serverId),
	navigate: (url) => window.location.assign(url),
};

/**
 * The checkout mutation. A successful answer starts the navigation and never
 * settles, so the mutation (and its button) stays pending until the page has
 * left: a second click during the redirect cannot open a second checkout.
 */
export function checkoutMutationOptions(
	serverId: string,
	queryClient: QueryClient,
	deps: CheckoutDeps = browserDeps
): UseMutationOptions<never, Error, void> {
	return {
		mutationFn: async () => {
			const { checkoutUrl, server } = await deps.checkout(serverId);
			queryClient.setQueryData(queryKeys.server(serverId), server);
			deps.navigate(checkoutUrl);
			return new Promise<never>(() => undefined);
		},
		onError: (error) =>
			toast.error(`Could not open checkout: ${errorMessage(error)}`),
	};
}

/**
 * Reopen (or recreate) the Polar checkout of a `pending_payment` server and
 * send the browser there (F7c).
 */
export function useCompleteCheckout(serverId: string) {
	const queryClient = useQueryClient();
	const mutation = useMutation(checkoutMutationOptions(serverId, queryClient));
	const { isPending, mutate: send, reset } = mutation;
	// Synchronous latch: blocks a second click before React re-renders.
	const sending = useRef<boolean>(false);
	const mutate = useCallback(() => {
		if (sending.current) {
			return;
		}
		sending.current = true;
		send(undefined, {
			onError: () => {
				sending.current = false;
			},
		});
	}, [send]);
	// Back from the checkout page (back-forward cache): the page is live again.
	useEffect(() => {
		const onShow = (event: PageTransitionEvent) => {
			if (event.persisted) {
				sending.current = false;
				reset();
			}
		};
		window.addEventListener("pageshow", onShow);
		return () => window.removeEventListener("pageshow", onShow);
	}, [reset]);
	return { isPending, mutate };
}
