"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	Table,
	TableBody,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { AlertTriangle, ArrowDown, ArrowUp } from "lucide-react";
import { useCallback } from "react";

import { SkeletonOf } from "@/components/skullet";
import { errorMessage } from "@/lib/errors";
import {
	ariaSort,
	type BackupSort,
	type BackupSortKey,
	canDeleteBackup,
	selectAllState,
} from "@/lib/panel/backups-pro";

import { usePanel } from "../panel-context";
import type { BackupConfirm } from "./backup-confirm";
import { BackupRow } from "./backup-row";
import { BackupsEmpty } from "./backups-empty";
import { SAMPLE_BACKUPS } from "./skeleton-samples";

function SortHead({
	className,
	label,
	onSort,
	sort,
	sortKey,
}: {
	className?: string;
	label: string;
	onSort: (key: BackupSortKey) => void;
	sort: BackupSort;
	sortKey: BackupSortKey;
}) {
	const click = useCallback(() => onSort(sortKey), [onSort, sortKey]);
	const active = sort.key === sortKey;
	const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
	return (
		<TableHead
			aria-sort={ariaSort(sort, sortKey)}
			className={className}
			scope="col"
		>
			<button
				className="inline-flex items-center gap-1 rounded-sm align-middle outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:h-8"
				onClick={click}
				title={`Sort by ${label.toLowerCase()}`}
				type="button"
			>
				{label}
				<Arrow aria-hidden className={active ? "size-3" : "size-3 opacity-0"} />
			</button>
		</TableHead>
	);
}

/** The list of backups in each of its states: loading, failed, empty, rows. */
export function BackupsTable({
	backups,
	busy,
	copyingId,
	error,
	onClearSearch,
	onConfirm,
	onCopyOffsite,
	onCreate,
	onRetry,
	onSelect,
	onSelectAll,
	onSort,
	retrying,
	searching,
	selected,
	showLocation,
	sort,
	view,
}: {
	backups: BackupRecordDto[];
	busy: boolean;
	copyingId: string | null;
	error: unknown;
	onClearSearch: () => void;
	onConfirm: (confirm: BackupConfirm) => void;
	onCopyOffsite: (backup: BackupRecordDto) => void;
	onCreate: () => void;
	onRetry: () => void;
	onSelect: (id: string, on: boolean) => void;
	onSelectAll: (on: boolean) => void;
	onSort: (key: BackupSortKey) => void;
	retrying: boolean;
	searching: boolean;
	selected: ReadonlySet<string>;
	showLocation: boolean;
	sort: BackupSort;
	view: BackupsResponse | undefined;
}) {
	const { server } = usePanel();
	if (error && !view) {
		return (
			<Alert variant="destructive">
				<AlertTriangle />
				<AlertTitle>Couldn't load backups</AlertTitle>
				<AlertDescription className="grid justify-items-start gap-3">
					<p>{errorMessage(error)}</p>
					<Button
						disabled={retrying}
						onClick={onRetry}
						size="sm"
						variant="outline"
					>
						Try again
					</Button>
				</AlertDescription>
			</Alert>
		);
	}
	const renderList = (shown: BackupsResponse, isSample: boolean) => {
		const rows = isSample ? shown.backups : backups;
		if (rows.length === 0) {
			return (
				<BackupsEmpty
					agentOnline={shown.agentOnline}
					onClearSearch={onClearSearch}
					onCreate={onCreate}
					searching={searching}
				/>
			);
		}
		const selectable = rows
			.filter((backup) => canDeleteBackup(backup, shown))
			.map((backup) => backup.id);
		const allState = selectAllState(selected, selectable);
		return (
			<Table className="max-lg:block max-lg:[&>tbody]:block max-lg:[&>thead]:block">
				<TableHeader>
					<TableRow className="max-lg:flex max-lg:items-center">
						<TableHead
							className="w-8 pr-0 max-lg:flex max-lg:items-center"
							scope="col"
						>
							<Checkbox
								aria-label="Select all backups"
								checked={allState === "all"}
								disabled={selectable.length === 0}
								indeterminate={allState === "some"}
								onCheckedChange={onSelectAll}
							/>
						</TableHead>
						<SortHead
							className="max-lg:flex max-lg:items-center max-lg:pr-0"
							label="Name"
							onSort={onSort}
							sort={sort}
							sortKey="name"
						/>
						<SortHead
							className="max-lg:flex max-lg:items-center max-lg:pr-0 lg:text-right lg:[&>button]:flex-row-reverse"
							label="Size"
							onSort={onSort}
							sort={sort}
							sortKey="size"
						/>
						<SortHead
							className="max-lg:flex max-lg:items-center"
							label="Created"
							onSort={onSort}
							sort={sort}
							sortKey="created"
						/>
						<TableHead className="max-lg:hidden" scope="col">
							<span className="sr-only">Actions</span>
						</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((backup) => (
						<BackupRow
							backup={backup}
							busy={busy}
							copying={copyingId === backup.id}
							key={backup.id}
							onConfirm={onConfirm}
							onCopyOffsite={onCopyOffsite}
							onSelect={onSelect}
							selected={selected.has(backup.id)}
							showLocation={showLocation}
							view={shown}
						/>
					))}
				</TableBody>
			</Table>
		);
	};
	return (
		<SkeletonOf
			data={view}
			id={`panel-backups-${server.id}`}
			label="Loading backups"
			sample={SAMPLE_BACKUPS}
		>
			{renderList}
		</SkeletonOf>
	);
}
