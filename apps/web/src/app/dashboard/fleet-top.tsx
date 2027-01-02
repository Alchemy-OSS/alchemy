import type { GameServerDto } from "@alchemy/shared/api";
import type { Stats } from "@alchemy/shared/protocol";
import { type ComponentProps, useCallback, useRef } from "react";

import { SkeletonOf } from "@/components/skullet";
import { statusCounts } from "@/lib/dashboard";

import { GroupFilterMenu } from "./fleet-groups";
import { FleetOverview } from "./fleet-overview";
import { FleetToolbar } from "./fleet-toolbar";
import { SAMPLE_SERVERS } from "./skeleton-samples";

type ToolbarProps = Omit<
	ComponentProps<typeof FleetToolbar>,
	"counts" | "groupFilter"
>;

interface FleetTopProps extends ToolbarProps {
	billingEnabled: boolean;
	onGroupFilter: (group: string) => void;
	/** The servers are still on their way. */
	pending: boolean;
	servers: GameServerDto[] | undefined;
	stats: ReadonlyMap<string, Stats>;
}

/**
 * What stands above the server list: the tiles, the heading and the toolbar.
 * It keeps its place while the servers load, so the list below it does not
 * jump down half a phone screen when they arrive (#56).
 */
export function FleetTop({
	billingEnabled,
	onGroupFilter,
	pending,
	searchRef,
	servers,
	stats,
	statusMark,
	...toolbar
}: FleetTopProps) {
	const { filters, onStatus } = toolbar;
	const sampleSearchRef = useRef<HTMLInputElement | null>(null);
	const onShowAttention = useCallback(() => onStatus("attention"), [onStatus]);
	if (!(pending || servers?.length)) {
		return null;
	}
	return (
		<SkeletonOf
			data={servers}
			id="dashboard-top"
			label="Loading the overview"
			sample={SAMPLE_SERVERS}
		>
			{(list, isSample) => {
				const counts = statusCounts(list);
				return (
					<>
						<FleetOverview
							billingEnabled={billingEnabled}
							counts={counts}
							onShowAttention={onShowAttention}
							servers={list}
							stats={stats}
						/>
						<h2 className="mt-10 mb-4 font-medium text-[15px]">Servers</h2>
						<FleetToolbar
							{...toolbar}
							counts={counts}
							groupFilter={
								<GroupFilterMenu
									onChange={onGroupFilter}
									servers={list}
									value={filters.group ?? ""}
								/>
							}
							searchRef={isSample ? sampleSearchRef : searchRef}
							statusMark={isSample ? undefined : statusMark}
						/>
					</>
				);
			}}
		</SkeletonOf>
	);
}
