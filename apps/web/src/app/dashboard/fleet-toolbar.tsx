"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Input } from "@alchemy/ui/components/input";
import {
	BAR,
	CHIP_MARK,
	SlideChip,
	SlideMark,
} from "@alchemy/ui/components/tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import {
	AlignJustify,
	ArrowUpDown,
	Layers,
	LayoutGrid,
	List,
	type LucideIcon,
	Search,
} from "lucide-react";
import { type ReactNode, type RefObject, useCallback } from "react";

import { Keys } from "@/components/keys";
import {
	type DashboardFilters,
	STATUS_FILTER_LABELS,
	STATUS_FILTERS,
	type StatusFilter,
} from "@/lib/dashboard";
import {
	type DashboardPrefs,
	type DashboardViewMode,
	GROUP_KEYS,
	GROUP_LABELS,
	type GroupKey,
	nextSort,
	SORT_KEYS,
	SORT_LABELS,
	type SortDir,
	type SortKey,
	sortDirLabel,
	VIEW_LABELS,
	VIEWS,
} from "@/lib/dashboard-fleet";

const VIEW_ICONS: Record<DashboardViewMode, LucideIcon> = {
	compact: AlignJustify,
	grid: LayoutGrid,
	list: List,
};

const SEARCH_KEYS = ["/"] as const;
const SORT_DIRS: readonly SortDir[] = ["asc", "desc"];

function StatusChip({
	value,
	active,
	count,
	onSelect,
}: {
	value: StatusFilter;
	active: boolean;
	count: number;
	onSelect: (value: StatusFilter) => void;
}) {
	return (
		<SlideChip active={active} onSelect={onSelect} tab={value}>
			{STATUS_FILTER_LABELS[value]}
			<span
				className={cn(
					"tabular-nums",
					value === "attention" && count > 0
						? "text-destructive"
						: "text-muted-foreground"
				)}
			>
				{count}
			</span>
		</SlideChip>
	);
}

function ViewButton({
	value,
	active,
	onSelect,
}: {
	value: DashboardViewMode;
	active: boolean;
	onSelect: (value: DashboardViewMode) => void;
}) {
	const Icon = VIEW_ICONS[value];
	const onClick = useCallback(() => onSelect(value), [onSelect, value]);
	return (
		<Button
			aria-label={`${VIEW_LABELS[value]} view`}
			aria-pressed={active}
			onClick={onClick}
			size="icon-sm"
			title={VIEW_LABELS[value]}
			variant={active ? "secondary" : "ghost"}
		>
			<Icon />
		</Button>
	);
}

function SortMenu({
	sortKey,
	sortDir,
	onSort,
}: {
	sortKey: SortKey;
	sortDir: SortDir;
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
}) {
	const onKey = useCallback(
		(value: unknown) => {
			if (value !== sortKey) {
				onSort(nextSort({ sortDir, sortKey }, value as SortKey));
			}
		},
		[onSort, sortDir, sortKey]
	);
	const onDir = useCallback(
		(value: unknown) => onSort({ sortDir: value as SortDir, sortKey }),
		[onSort, sortKey]
	);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={`Sort: ${SORT_LABELS[sortKey]}, ${sortDirLabel(sortKey, sortDir)}`}
						size="sm"
						variant="ghost"
					/>
				}
			>
				<ArrowUpDown />
				<span className="hidden sm:inline">{SORT_LABELS[sortKey]}</span>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-44">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Sort by</DropdownMenuLabel>
					<DropdownMenuRadioGroup onValueChange={onKey} value={sortKey}>
						{SORT_KEYS.map((key) => (
							<DropdownMenuRadioItem key={key} value={key}>
								{SORT_LABELS[key]}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					<DropdownMenuLabel>Order</DropdownMenuLabel>
					<DropdownMenuRadioGroup onValueChange={onDir} value={sortDir}>
						{SORT_DIRS.map((dir) => (
							<DropdownMenuRadioItem key={dir} value={dir}>
								{sortDirLabel(sortKey, dir)}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function GroupMenu({
	group,
	onGroup,
}: {
	group: GroupKey;
	onGroup: (group: GroupKey) => void;
}) {
	const onValue = useCallback(
		(value: unknown) => onGroup(value as GroupKey),
		[onGroup]
	);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={
							group === "none"
								? "Group servers"
								: `Grouped by ${GROUP_LABELS[group].toLowerCase()}`
						}
						size="sm"
						variant="ghost"
					/>
				}
			>
				<Layers />
				<span className="hidden sm:inline">
					{group === "none" ? "Group" : GROUP_LABELS[group]}
				</span>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-44">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Group by</DropdownMenuLabel>
					<DropdownMenuRadioGroup onValueChange={onValue} value={group}>
						{GROUP_KEYS.map((key) => (
							<DropdownMenuRadioItem key={key} value={key}>
								{GROUP_LABELS[key]}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * Search, sort, grouping and layout on one line; the status chips with
 * their counts on the next.
 */
export function FleetToolbar({
	filters,
	counts,
	prefs,
	searchRef,
	onQuery,
	onStatus,
	onSort,
	onGroup,
	onView,
	groupFilter,
	statusMark,
}: {
	filters: DashboardFilters;
	counts: Record<StatusFilter, number>;
	prefs: DashboardPrefs;
	searchRef: RefObject<HTMLInputElement | null>;
	onQuery: (event: React.ChangeEvent<HTMLInputElement>) => void;
	onStatus: (status: StatusFilter) => void;
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
	onGroup: (group: GroupKey) => void;
	onView: (view: DashboardViewMode) => void;
	/** The server group filter menu, shown before sorting. */
	groupFilter?: ReactNode;
	/** The mark of the open status while it slides; none in the skeleton. */
	statusMark: RefObject<HTMLSpanElement | null> | undefined;
}) {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center gap-1">
				<div className="relative mr-1 min-w-0 flex-1">
					<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<Input
						aria-keyshortcuts="/"
						aria-label="Search servers"
						className={cn("text-ellipsis pl-8", filters.q ? null : "md:pr-9")}
						maxLength={64}
						onChange={onQuery}
						placeholder="Search by name, game or address"
						ref={searchRef}
						type="search"
						value={filters.q}
					/>
					{filters.q ? null : (
						<Keys
							className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 md:inline-flex"
							keys={SEARCH_KEYS}
						/>
					)}
				</div>
				{groupFilter}
				<SortMenu
					onSort={onSort}
					sortDir={prefs.sortDir}
					sortKey={prefs.sortKey}
				/>
				<GroupMenu group={prefs.group} onGroup={onGroup} />
				<fieldset className="ml-1 hidden gap-0.5 sm:flex">
					<legend className="sr-only">Layout</legend>
					{VIEWS.map((value) => (
						<ViewButton
							active={prefs.view === value}
							key={value}
							onSelect={onView}
							value={value}
						/>
					))}
				</fieldset>
			</div>
			<fieldset className="-mx-4 min-w-0 sm:mx-0">
				<legend className="sr-only">Status</legend>
				<div
					className={cn(
						BAR,
						"flex gap-0.5 overflow-x-auto px-4 [scrollbar-width:none] sm:px-0 [&::-webkit-scrollbar]:hidden"
					)}
				>
					{STATUS_FILTERS.map((value) => (
						<StatusChip
							active={filters.status === value}
							count={counts[value]}
							key={value}
							onSelect={onStatus}
							value={value}
						/>
					))}
					<SlideMark className={CHIP_MARK} ref={statusMark} />
				</div>
			</fieldset>
		</div>
	);
}
