import type { GameServerDto } from "@alchemy/shared/api";
import type { Stats } from "@alchemy/shared/protocol";
import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { wantsPlayerCount } from "@/lib/dashboard";

import { statsSummaryQuery } from "./card-footer-status";

const EMPTY_STATS: ReadonlyMap<string, Stats> = new Map();

function combineStats(
	results: UseQueryResult<{ stats: Stats | null }>[]
): (Stats | null)[] {
	return results.map((result) => result.data?.stats ?? null);
}

/**
 * Live numbers (players, memory) of every running server the caller may
 * read, by server id. Shares its cache with the cards' player counts.
 */
export function useFleetStats(
	servers: GameServerDto[] | undefined
): ReadonlyMap<string, Stats> {
	const ids = useMemo(
		() => (servers ?? []).filter(wantsPlayerCount).map((server) => server.id),
		[servers]
	);
	const list = useQueries({
		combine: combineStats,
		queries: ids.map(statsSummaryQuery),
	});
	return useMemo(() => {
		if (ids.length === 0) {
			return EMPTY_STATS;
		}
		const map = new Map<string, Stats>();
		ids.forEach((id, index) => {
			const stats = list[index];
			if (stats) {
				map.set(id, stats);
			}
		});
		return map;
	}, [ids, list]);
}
