import type { QueryClient, UseMutationOptions } from "@tanstack/react-query";

import { panelKeys } from "./queries";

/**
 * A change on the Members card. The list is read again however it ended: a
 * refusal mostly means that somebody else changed the member or the invite
 * meanwhile, and the card still shows the old state.
 */
export function memberMutation<TData, TVariables = void>(
	queryClient: Pick<QueryClient, "invalidateQueries">,
	serverId: string,
	options: Omit<UseMutationOptions<TData, Error, TVariables>, "onSettled">
): UseMutationOptions<TData, Error, TVariables> {
	return {
		...options,
		onSettled: () => {
			queryClient.invalidateQueries({ queryKey: panelKeys.members(serverId) });
		},
	};
}
