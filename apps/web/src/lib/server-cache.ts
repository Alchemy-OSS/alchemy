import type { GameServerDto } from "@alchemy/shared/api";
import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-keys";

interface ServerList {
	servers: GameServerDto[];
}

/** The dashboard's power and wake buttons. */
export type QuickAction = "start" | "stop" | "restart" | "wake";

type Patch = (server: GameServerDto) => GameServerDto;

/**
 * Change one server's entry in the dashboard list, when the list holds it.
 * Otherwise the list is not written at all: any write, even of the same
 * value, would count it as fresh and skip a reload it still needs.
 */
function patchListEntry(
	queryClient: QueryClient,
	id: string,
	patch: Patch
): void {
	queryClient.setQueryData<ServerList>(queryKeys.servers, (prev) =>
		prev?.servers.some((entry) => entry.id === id)
			? {
					servers: prev.servers.map((entry) =>
						entry.id === id ? patch(entry) : entry
					),
				}
			: undefined
	);
}

/**
 * Change one server wherever the browser holds it: its own record (the panel)
 * and its entry in the dashboard list. A cache that does not hold the server
 * is left alone.
 */
function patchServer(queryClient: QueryClient, id: string, patch: Patch) {
	queryClient.setQueryData<GameServerDto>(queryKeys.server(id), (prev) =>
		prev ? patch(prev) : prev
	);
	patchListEntry(queryClient, id, patch);
}

/**
 * Keep a server the API just answered with, so the next view of it (the
 * panel after a create, a card after a wake) needs no second request. Its
 * own record is written even when the browser did not hold it yet.
 */
export function rememberServer(
	queryClient: QueryClient,
	server: GameServerDto
): void {
	queryClient.setQueryData(queryKeys.server(server.id), server);
	patchListEntry(queryClient, server.id, () => server);
}

/** How a server looks once the API has taken the action, before it reports so. */
export function expectedAfter(
	server: GameServerDto,
	action: QuickAction
): GameServerDto {
	if (action === "wake") {
		return { ...server, status: "waking" };
	}
	// A restart stops the game first.
	return {
		...server,
		powerState: action === "start" ? "starting" : "stopping",
	};
}

/**
 * Show a power action's effect at once, before the API answers. Returns what
 * puts the previous state back when the request fails.
 */
export async function showPowerAction(
	queryClient: QueryClient,
	id: string,
	action: QuickAction
): Promise<() => void> {
	// A list refresh already on its way would bring back the old state.
	await queryClient.cancelQueries({ exact: true, queryKey: queryKeys.servers });
	const list = queryClient.getQueryData<ServerList>(queryKeys.servers);
	const record = queryClient.getQueryData<GameServerDto>(queryKeys.server(id));
	patchServer(queryClient, id, (server) => expectedAfter(server, action));
	return () => {
		if (list) {
			queryClient.setQueryData(queryKeys.servers, list);
		}
		if (record) {
			queryClient.setQueryData(queryKeys.server(id), record);
		}
	};
}
