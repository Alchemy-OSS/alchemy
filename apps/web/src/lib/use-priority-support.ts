"use client";

import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { queryKeys } from "@/lib/query-keys";

/**
 * Priority support of the signed-in account
 * (`GET /api/account/addons/priority-support`). Older APIs answer 404,
 * which leaves `data` undefined.
 */
export function usePrioritySupport(enabled = true) {
	return useQuery({
		enabled,
		queryFn: api.account.prioritySupport,
		queryKey: queryKeys.prioritySupport,
		retry: false,
		staleTime: 60_000,
	});
}

/**
 * Whether the signed-in account's support requests carry the priority
 * mark. False while loading, when signed out and on older APIs.
 */
export function usePriorityMarked(): boolean {
	const { data: session } = authClient.useSession();
	return usePrioritySupport(Boolean(session)).data?.marked === true;
}
