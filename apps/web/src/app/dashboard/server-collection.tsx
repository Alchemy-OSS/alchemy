"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { LOCATIONS, type LocationId } from "@alchemy/shared/plans";
import type { Stats } from "@alchemy/shared/protocol";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import {
	Collapsible,
	CollapsibleContent,
} from "@alchemy/ui/components/collapsible";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import { SkeletonOf } from "@/components/skullet";
import { READY_IN, shortGameNamesSentence } from "@/lib/copy";
import {
	collapseKey,
	type DashboardViewMode,
	type GroupKey,
	type ServerGroup,
	type SortDir,
	type SortKey,
} from "@/lib/dashboard-fleet";
import { errorMessage } from "@/lib/errors";
import { routes } from "@/lib/routes";

import { GroupHeader } from "./group-header";
import {
	ListHeader,
	ServerCard,
	type ServerItemProps,
	ServerRow,
} from "./server-items";
import { SAMPLE_SERVERS } from "./skeleton-samples";

interface CollectionProps {
	collapsed: readonly string[];
	cursor: string | null;
	data: GameServerDto[] | undefined;
	error: Error | null;
	groupKey: GroupKey;
	/** `data` after search and status filters, sorted and grouped. */
	groups: ServerGroup<GameServerDto>[];
	onClearFilters: () => void;
	onPin: (id: string) => void;
	onRetry: () => void;
	onSelect: (id: string, range: boolean) => void;
	onSelectAll: () => void;
	onShowAllStatuses: () => void;
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
	onToggleGroup: (groupId: string) => void;
	/** Servers the search finds under other statuses (0 without a status filter). */
	otherStatusMatches: number;
	pending: boolean;
	pinned: ReadonlySet<string>;
	selected: ReadonlySet<string>;
	selection: "all" | "some" | "none";
	sort: { sortDir: SortDir; sortKey: SortKey };
	stats: ReadonlyMap<string, Stats>;
	view: DashboardViewMode;
}

function GroupBody({
	servers,
	props,
}: {
	servers: GameServerDto[];
	props: CollectionProps;
}) {
	const item = (server: GameServerDto): ServerItemProps => ({
		cursor: props.cursor === server.id,
		onPin: props.onPin,
		onSelect: props.onSelect,
		pinned: props.pinned.has(server.id),
		selected: props.selected.has(server.id),
		server,
	});
	if (props.view === "grid") {
		return (
			<div className="grid @4xl:grid-cols-3 @xl:grid-cols-2 gap-3">
				{servers.map((server) => (
					<ServerCard key={server.id} {...item(server)} />
				))}
			</div>
		);
	}
	return (
		<div className="overflow-hidden rounded-xl bg-card">
			{servers.map((server) => (
				<ServerRow
					compact={props.view === "compact"}
					key={server.id}
					stats={props.stats.get(server.id) ?? null}
					{...item(server)}
				/>
			))}
		</div>
	);
}

/** One group under its header; the header folds it on the springs. */
function GroupSection({
	group,
	props,
}: {
	group: ServerGroup<GameServerDto>;
	props: CollectionProps;
}) {
	const { groupKey, onToggleGroup } = props;
	const onOpenChange = useCallback(
		() => onToggleGroup(group.id),
		[group.id, onToggleGroup]
	);
	return (
		<Collapsible
			onOpenChange={onOpenChange}
			open={!props.collapsed.includes(collapseKey(groupKey, group.id))}
			render={<section aria-label={group.label || undefined} />}
		>
			<GroupHeader
				count={group.servers.length}
				label={group.label}
				location={
					groupKey === "location"
						? LOCATIONS[group.id as LocationId]
						: undefined
				}
			/>
			<CollapsibleContent>
				<GroupBody props={props} servers={group.servers} />
			</CollapsibleContent>
		</Collapsible>
	);
}

/** The servers once they are known: the empty states, else every group. */
function ServerList({
	data,
	props,
}: {
	data: GameServerDto[];
	props: CollectionProps;
}) {
	const { groups, groupKey, view } = props;
	if (data.length === 0) {
		return (
			<Empty className="py-20">
				<EmptyHeader>
					<EmptyTitle>No servers yet</EmptyTitle>
					<EmptyDescription>
						Pick from {shortGameNamesSentence()}. Ready in {READY_IN}.
					</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Link className={buttonVariants()} href={routes.deploy()}>
						<Plus /> Deploy a server
					</Link>
				</EmptyContent>
			</Empty>
		);
	}
	if (groups.length === 0) {
		const others = props.otherStatusMatches;
		return (
			<Empty className="py-16">
				<EmptyHeader>
					<EmptyTitle>No servers match</EmptyTitle>
					<EmptyDescription>
						{others > 0
							? `${others} server${others === 1 ? " matches" : "s match"} under other statuses.`
							: "Try another search or filter."}
					</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					{others > 0 ? (
						<Button onClick={props.onShowAllStatuses} variant="outline">
							Show all statuses
						</Button>
					) : (
						<Button onClick={props.onClearFilters} variant="outline">
							Clear filters
						</Button>
					)}
				</EmptyContent>
			</Empty>
		);
	}
	return (
		<div className="@container">
			{view === "grid" ? null : (
				<ListHeader
					onSelectAll={props.onSelectAll}
					onSort={props.onSort}
					selection={props.selection}
					sort={props.sort}
				/>
			)}
			<div className={groupKey === "none" ? undefined : "space-y-4"}>
				{groups.map((group) =>
					groupKey === "none" ? (
						<section aria-label={group.label || undefined} key={group.id}>
							<GroupBody props={props} servers={group.servers} />
						</section>
					) : (
						<GroupSection group={group} key={group.id} props={props} />
					)
				)}
			</div>
		</div>
	);
}

/**
 * What the loading skeleton is measured from: the sample servers as one
 * plain list in the saved view, with nothing ticked.
 */
function sampleProps(
	props: CollectionProps,
	servers: GameServerDto[]
): CollectionProps {
	return {
		...props,
		groupKey: "none",
		groups: [{ id: "sample", label: "", servers }],
		selection: "none",
	};
}

export function ServerCollection(props: CollectionProps) {
	const { pending, error, data } = props;
	if (!pending && (error || !data)) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>Couldn't load your servers</EmptyTitle>
					<EmptyDescription>{errorMessage(error)}</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button onClick={props.onRetry} variant="outline">
						Try again
					</Button>
				</EmptyContent>
			</Empty>
		);
	}
	return (
		<SkeletonOf
			data={data}
			id="dashboard-servers"
			label="Loading servers"
			sample={SAMPLE_SERVERS}
		>
			{(servers, isSample) => (
				<ServerList
					data={servers}
					props={isSample ? sampleProps(props, servers) : props}
				/>
			)}
		</SkeletonOf>
	);
}
