"use client";

import type {
	BackupRecordDto,
	DeleteBackupScope,
} from "@alchemy/shared/backups-offsite";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import {
	AlertDialog,
	AlertDialogContent,
} from "@alchemy/ui/components/alert-dialog";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { Moon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/lib/api";
import { isBackupInFlight, offsiteUnavailableText } from "@/lib/panel/backups";
import {
	backupCountLabel,
	backupTotals,
	canDeleteBackup,
	filterBackups,
	pruneSelection,
	sortBackupsBy,
	toggleSelected,
} from "@/lib/panel/backups-pro";
import { formatBytes } from "@/lib/panel/format";
import { panelKeys } from "@/lib/panel/queries";
import { shortcutStore } from "@/lib/shortcuts";
import { useFeatures } from "@/lib/use-billing";

import { usePanel } from "../panel-context";
import { AgentGate } from "../state-screens";
import type { BackupConfirm } from "./backup-confirm";
import {
	BulkDeleteDialogBody,
	DeleteDialogBody,
	RestoreDialogBody,
} from "./backup-dialogs";
import { BackupExcludeCard } from "./backup-exclude-card";
import { BackupStorageCard } from "./backup-storage-card";
import { BackupsTable } from "./backups-table";
import { BackupsToolbar } from "./backups-toolbar";
import { CreateBackupForm, type CreateControls } from "./create-backup-form";
import { useBackupCommands } from "./use-backup-commands";
import { useBackupMutations } from "./use-backup-mutations";
import { useBackupSort } from "./use-backup-sort";
import { usePageKeys } from "./use-page-keys";

/** Statuses that keep the tab polling slowly as a safety net. */
const POLL_WHILE_BUSY_MS = 5000;
/** Hibernated servers: the record list only changes through the sweep. */
const OFFLINE_STATUSES = new Set(["hibernated", "hibernating", "waking"]);

const SHORTCUTS = {
	heading: "Backups",
	id: "backups",
	items: [
		{ keys: ["N"], label: "New backup" },
		{ keys: ["F"], label: "Search backups" },
		{ keys: ["Esc"], label: "Clear the search or the selection" },
	],
	order: 100,
} as const;

/** One quiet line: how many, how much disk, and what failed. */
function summaryText(
	shown: number,
	totals: ReturnType<typeof backupTotals>
): string {
	const parts = [
		backupCountLabel(shown, totals.count),
		`${formatBytes(totals.localBytes)} used on the server's disk`,
	];
	if (totals.failed > 0) {
		parts.push(`${totals.failed} failed`);
	}
	return parts.join(" · ");
}

function BackupsPanel() {
	const { server } = usePanel();
	const features = useFeatures();
	const [confirm, setConfirm] = useState<BackupConfirm>(null);
	const [search, setSearch] = useState("");
	const [sort, onSort] = useBackupSort();
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	const searchRef = useRef<HTMLInputElement>(null);
	const createControls = useRef<CreateControls | null>(null);

	const query = useQuery({
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
		// Live frames update the list; poll slowly while something is in flight.
		refetchInterval: (q) =>
			q.state.data?.backups.some(isBackupInFlight) ? POLL_WHILE_BUSY_MS : false,
	});
	const { refetch } = query;
	const onRetry = useCallback(() => {
		refetch();
	}, [refetch]);
	const { bulkRemove, copyOffsite, remove, restore } = useBackupMutations(
		server.id
	);

	const view = query.data;
	const all = useMemo(() => view?.backups ?? [], [view]);
	const backups = useMemo(
		() => sortBackupsBy(filterBackups(all, search), sort),
		[all, search, sort]
	);
	// Ids of backups that left the list (deleted elsewhere) drop out.
	const selected = useMemo(() => pruneSelection(picked, all), [all, picked]);

	const onOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setConfirm(null);
		}
	}, []);
	const onRestore = useCallback(() => {
		if (confirm?.kind === "restore") {
			restore.mutate(confirm.backup);
		}
		setConfirm(null);
	}, [confirm, restore]);
	const onDelete = useCallback(
		(scope: DeleteBackupScope) => {
			if (confirm?.kind === "delete") {
				remove.mutate({ backup: confirm.backup, scope });
			}
			setConfirm(null);
		},
		[confirm, remove]
	);
	const runBulkRemove = bulkRemove.mutate;
	const onBulkDelete = useCallback(
		(targets: BackupRecordDto[]) => {
			runBulkRemove(targets);
			setPicked(new Set());
			setConfirm(null);
		},
		[runBulkRemove]
	);
	const onCopyOffsite = useCallback(
		(backup: BackupRecordDto) => copyOffsite.mutate(backup),
		[copyOffsite]
	);
	const clearSearch = useCallback(() => setSearch(""), []);
	const onSelect = useCallback(
		(id: string, on: boolean) =>
			setPicked((current) => toggleSelected(current, id, on)),
		[]
	);
	const agentOnline = view?.agentOnline ?? true;
	const onSelectAll = useCallback(
		(on: boolean) =>
			setPicked(
				on
					? new Set(
							backups
								.filter((backup) => canDeleteBackup(backup, { agentOnline }))
								.map((backup) => backup.id)
						)
					: new Set()
			),
		[agentOnline, backups]
	);
	const clearSelection = useCallback(() => setPicked(new Set()), []);
	const askBulkDelete = useCallback(() => setConfirm({ kind: "bulk" }), []);
	const focusSearch = useCallback(() => {
		const input = searchRef.current;
		if (!input) {
			return false;
		}
		input.focus();
		input.select();
		return true;
	}, []);
	const focusName = useCallback(
		() => createControls.current?.focusName() ?? false,
		[]
	);
	const createNow = useCallback(() => {
		const controls = createControls.current;
		// Without a usable name there is nothing to start: ask for one.
		if (controls && !controls.create()) {
			controls.focusName();
		}
	}, []);

	const showLocation =
		features.offsiteBackups || all.some((b) => b.location !== "local");
	const busy =
		restore.isPending ||
		remove.isPending ||
		bulkRemove.isPending ||
		all.some((b) => b.status === "restoring" || b.status === "fetching");
	const totals = backupTotals(all);
	const offsite = view?.offsite;
	const slotsFull =
		offsite?.enabled === true && offsite.slotsUsed >= offsite.slots;
	const unavailable = features.offsiteBackups
		? offsiteUnavailableText(offsite?.reason ?? null)
		: null;
	const selectedCount = selected.size;

	usePageKeys({
		escape: () => {
			if (selectedCount > 0) {
				setPicked(new Set());
				return true;
			}
			return false;
		},
		f: focusSearch,
		n: focusName,
	});
	useEffect(() => shortcutStore.register(SHORTCUTS), []);
	useBackupCommands({
		agentOnline,
		all,
		busy,
		focusSearch,
		onCreate: createNow,
		selectedCount,
		setConfirm,
		view,
	});

	return (
		<div className="grid grid-cols-1 gap-10">
			<Card variant="plain">
				{agentOnline ? null : (
					<Alert>
						<Moon />
						<AlertTitle>Server asleep: offsite backups only</AlertTitle>
						<AlertDescription>
							Local backups live on the server and are listed from the last time
							it was awake. Wake the server to create or restore a backup;
							offsite copies can still be downloaded or deleted.
						</AlertDescription>
					</Alert>
				)}
				<CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
					<div className="grid gap-1">
						<CardTitle>Backups</CardTitle>
						{totals.count > 0 ? (
							<CardDescription className="tabular-nums">
								{summaryText(backups.length, totals)}
							</CardDescription>
						) : null}
						{slotsFull ? (
							<CardDescription>
								All {offsite.slots} offsite slots are used. Delete an offsite
								copy to make room for a new one.
							</CardDescription>
						) : null}
						{unavailable ? (
							<CardDescription>{unavailable}</CardDescription>
						) : null}
					</div>
					{view ? (
						<CreateBackupForm
							controls={createControls}
							disabled={!agentOnline}
							view={view}
						/>
					) : null}
				</CardHeader>
				<CardContent className="grid grid-cols-1 gap-4">
					{totals.count > 0 ? (
						<BackupsToolbar
							busy={busy}
							onClearSelection={clearSelection}
							onDeleteSelected={askBulkDelete}
							onSearch={setSearch}
							search={search}
							searchRef={searchRef}
							selectedCount={selectedCount}
						/>
					) : null}
					<BackupsTable
						backups={backups}
						busy={busy}
						copyingId={
							copyOffsite.isPending ? (copyOffsite.variables?.id ?? null) : null
						}
						error={query.error}
						onClearSearch={clearSearch}
						onConfirm={setConfirm}
						onCopyOffsite={onCopyOffsite}
						onCreate={createNow}
						onRetry={onRetry}
						onSelect={onSelect}
						onSelectAll={onSelectAll}
						onSort={onSort}
						retrying={query.isFetching}
						searching={search.trim().length > 0}
						selected={selected}
						showLocation={showLocation}
						sort={sort}
						view={view}
					/>
				</CardContent>
				<AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
					<AlertDialogContent>
						{confirm?.kind === "delete" ? (
							<DeleteDialogBody backup={confirm.backup} onDelete={onDelete} />
						) : null}
						{confirm?.kind === "restore" ? (
							<RestoreDialogBody
								backup={confirm.backup}
								backups={all}
								onRestore={onRestore}
							/>
						) : null}
						{confirm?.kind === "bulk" && view ? (
							<BulkDeleteDialogBody
								backups={all}
								onDelete={onBulkDelete}
								selected={selected}
								view={view}
							/>
						) : null}
					</AlertDialogContent>
				</AlertDialog>
			</Card>
			{agentOnline ? <BackupExcludeCard /> : null}
			{showLocation ? <BackupStorageCard /> : null}
		</div>
	);
}

/**
 * Backups tab (v4 F2). With offsite backups configured the list also works
 * while the server sleeps (the API serves the stored records).
 */
export function BackupsTab() {
	const { server } = usePanel();
	const features = useFeatures();
	if (features.offsiteBackups && OFFLINE_STATUSES.has(server.status)) {
		return <BackupsPanel />;
	}
	return (
		<AgentGate>
			<BackupsPanel />
		</AgentGate>
	);
}
