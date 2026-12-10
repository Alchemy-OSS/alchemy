"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { useQuery } from "@tanstack/react-query";

import { useIsSample } from "@/components/skullet";
import { api } from "@/lib/api";
import { cardFooterText, wantsPlayerCount } from "@/lib/dashboard";
import { formatRelativeTime } from "@/lib/format";
import { panelKeys } from "@/lib/panel/queries";
import { DASHBOARD_IDLE_POLL_MS } from "@/lib/server-status";
import { useWakerAvailable } from "@/lib/use-billing";

/** The live numbers of one running server, shared by cards, rows and sorting. */
export function statsSummaryQuery(id: string) {
	return {
		queryFn: () => api.stats(id),
		queryKey: panelKeys.statsSummary(id),
		refetchInterval: DASHBOARD_IDLE_POLL_MS,
		refetchIntervalInBackground: false,
		retry: false,
		staleTime: 30_000,
	};
}

/** Player count (U10): one cheap stats read per running card, refreshed slowly. */
export function CardFooterStatus({ server }: { server: GameServerDto }) {
	const wakerAvailable = useWakerAvailable(server.location);
	const isSample = useIsSample();
	const wanted = !isSample && wantsPlayerCount(server);
	const stats = useQuery({ ...statsSummaryQuery(server.id), enabled: wanted });
	const text = cardFooterText(
		server,
		wanted ? (stats.data?.stats?.players ?? null) : null,
		wakerAvailable
	);
	return (
		<span className="text-[13px] text-muted-foreground tabular-nums">
			{text ??
				(server.lastSeenAt
					? `Seen ${formatRelativeTime(server.lastSeenAt)}`
					: `Created ${formatRelativeTime(server.createdAt)}`)}
		</span>
	);
}
