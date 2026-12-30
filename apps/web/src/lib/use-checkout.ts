"use client";

import type { CheckoutResponse } from "@alchemy/shared/api";
import {
	type QueryClient,
	type UseMutationOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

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
 * Sends the browser to a new server's checkout. Back from that page
 * (back-forward cache) shows this page as it was left, busy for good: it
 * then opens the server's own page, which offers the same checkout again
 * (#214). Unlocking the form instead could create a second server.
 */
export function useCheckoutRedirect() {
	const router = useRouter();
	const left = useRef<{ serverId: string; toastId: number | string } | null>(
		null
	);
	useEffect(() => {
		const onShow = (event: PageTransitionEvent) => {
			if (event.persisted && left.current) {
				const { serverId, toastId } = left.current;
				left.current = null;
				toast.dismiss(toastId);
				router.push(routes.server(serverId));
			}
		};
		window.addEventListener("pageshow", onShow);
		return () => window.removeEventListener("pageshow", onShow);
	}, [router]);
	return useCallback((serverId: string, checkoutUrl: string) => {
		left.current = {
			serverId,
			toastId: toast.loading("Redirecting to checkout…"),
		};
		window.location.assign(checkoutUrl);
	}, []);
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
