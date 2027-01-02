import type { GameServerDto } from "@alchemy/shared/api";
import type { Stats } from "@alchemy/shared/protocol";
import { SlideFrame } from "@alchemy/ui/components/tab-slide";
import type { TabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import type { ComponentProps } from "react";

import {
	type DashboardFilters,
	filterServers,
	matchesInOtherStatuses,
	STATUS_FILTERS,
	type StatusFilter,
} from "@/lib/dashboard";
import {
	type DashboardPrefs,
	groupServers,
	sortServers,
} from "@/lib/dashboard-fleet";

import { ServerCollection } from "./server-collection";

interface Fleet {
	pinned: ReadonlySet<string>;
	prefs: DashboardPrefs;
	servers: GameServerDto[] | undefined;
	stats: ReadonlyMap<string, Stats>;
}

/** The servers that pass the filters, sorted and grouped as the list is. */
export function fleetGroups(
	{ pinned, prefs, servers, stats }: Fleet,
	filters: DashboardFilters
) {
	const sorted = sortServers(servers ? filterServers(servers, filters) : [], {
		dir: prefs.sortDir,
		key: prefs.sortKey,
		pinned,
		playersOnline: (id) => stats.get(id)?.players?.online,
	});
	return groupServers(sorted, prefs.group, pinned);
}

type CollectionProps = ComponentProps<typeof ServerCollection>;

/**
 * The server list of the open status, and next to it that of the status a
 * finger slides to on a phone.
 */
export function FleetPanes({
	filters,
	groups,
	prefs,
	slide,
	...list
}: Omit<
	CollectionProps,
	"collapsed" | "groupKey" | "otherStatusMatches" | "sort" | "view"
> & {
	filters: DashboardFilters;
	prefs: DashboardPrefs;
	slide: TabSlide<StatusFilter>;
}) {
	const { data, pinned, stats } = list;
	const groupsOf = (status: StatusFilter) =>
		status === filters.status
			? groups
			: fleetGroups(
					{ pinned, prefs, servers: data, stats },
					{ ...filters, status }
				);
	return (
		<SlideFrame ref={slide.frame}>
			{STATUS_FILTERS.filter(slide.shows).map((status) => {
				const shown = groupsOf(status);
				return (
					<div data-pane={status} key={status}>
						<ServerCollection
							{...list}
							collapsed={prefs.collapsed}
							groupKey={prefs.group}
							groups={shown}
							otherStatusMatches={
								data && shown.length === 0
									? matchesInOtherStatuses(data, { ...filters, status })
									: 0
							}
							sort={prefs}
							view={prefs.view}
						/>
					</div>
				);
			})}
		</SlideFrame>
	);
}
