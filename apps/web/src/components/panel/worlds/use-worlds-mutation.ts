import type { WorldsResponse } from "@alchemy/shared/worlds";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "../panel-context";

/**
 * A worlds change: on success the list takes the answer, backups and the
 * server refetch (a switch or reset may back up first and restart).
 */
export function useWorldsMutation<TInput>(
	run: (input: TInput) => Promise<WorldsResponse>,
	success: (input: TInput) => string
) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: run,
		onError: (error) => toast.error(errorMessage(error)),
		onSuccess: (data, input) => {
			queryClient.setQueryData(panelKeys.worlds(server.id), data);
			queryClient.invalidateQueries({ queryKey: panelKeys.backups(server.id) });
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.server(server.id),
			});
			toast.success(success(input));
		},
	});
}
