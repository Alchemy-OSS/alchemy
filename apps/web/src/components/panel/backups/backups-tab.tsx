"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
	DeleteBackupScope,
} from "@alchemy/shared/backups-offsite";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ArrowDown,
	ArrowUp,
	CloudUpload,
	Download,
	History,
	Loader2,
	Moon,
	Plus,
	Search,
	Trash2,
	X,
} from "lucide-react";
import {
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { api } from "@/lib/api";
import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { errorMessage } from "@/lib/errors";
import {
	backupActions,
	isBackupInFlight,
	LOCATION_LABELS,
	mergeBackupRecord,
	offsiteUnavailableText,
	removeBackupLocally,
} from "@/lib/panel/backups";
import {
	ariaSort,
	type BackupSort,
	type BackupSortKey,
	backupCountLabel,
	backupTotals,
	bulkDeletePlan,
	bulkDeleteResultText,
	canDeleteBackup,
	DEFAULT_BACKUP_SORT,
	filterBackups,
	nextBackupSort,
	pruneSelection,
	restoreImpact,
	selectAllState,
	sortBackupsBy,
	toggleSelected,
} from "@/lib/panel/backups-pro";
import { formatAgo, formatBytes, formatDateTime } from "@/lib/panel/format";
import { panelKeys } from "@/lib/panel/queries";
import { shortcutStore } from "@/lib/shortcuts";
import { useFeatures } from "@/lib/use-billing";

import { MeterBar } from "../charts";
import { usePanel } from "../panel-context";
import { AgentGate } from "../state-screens";
import { BackupExcludeCard } from "./backup-exclude-card";
import { usePageKeys } from "./use-page-keys";

type Confirm =
	| { kind: "restore"; backup: BackupRecordDto }
	| { kind: "delete"; backup: BackupRecordDto }
	| { kind: "bulk" }
	| null;

/** What the page shortcuts and the command palette can ask of the create form. */
interface CreateControls {
	create: () => boolean;
	focusName: () => boolean;
}

const STATUS_VARIANT: Record<
	BackupRecordDto["status"],
	"outline" | "secondary" | "destructive" | "default"
> = {
	creating: "secondary",
	failed: "destructive",
	fetching: "secondary",
	ready: "outline",
	restoring: "secondary",
	uploading: "secondary",
};

const STATUS_LABELS: Record<BackupRecordDto["status"], string> = {
	creating: "Creating",
	failed: "Failed",
	fetching: "Downloading",
	ready: "Ready",
	restoring: "Restoring",
	uploading: "Copying offsite",
};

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

function defaultBackupName() {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function LocationBadge({ backup }: { backup: BackupRecordDto }) {
	const expires = backup.remote?.expiresAt;
	return (
		<Badge
			title={
				expires
					? `Offsite copy kept until ${formatDateTime(expires)}`
					: undefined
			}
			variant={backup.location === "local" ? "outline" : "secondary"}
		>
			{LOCATION_LABELS[backup.location]}
		</Badge>
	);
}

function BackupRow({
	backup,
	view,
	busy,
	showLocation,
	onConfirm,
	onCopyOffsite,
	onSelect,
	copying,
	selected,
}: {
	backup: BackupRecordDto;
	view: BackupsResponse;
	busy: boolean;
	showLocation: boolean;
	onConfirm: (confirm: Confirm) => void;
	onCopyOffsite: (backup: BackupRecordDto) => void;
	onSelect: (id: string, on: boolean) => void;
	copying: boolean;
	selected: boolean;
}) {
	const { server } = usePanel();
	const actions = backupActions(backup, view);
	const restore = useCallback(
		() => onConfirm({ backup, kind: "restore" }),
		[backup, onConfirm]
	);
	const remove = useCallback(
		() => onConfirm({ backup, kind: "delete" }),
		[backup, onConfirm]
	);
	const copy = useCallback(
		() => onCopyOffsite(backup),
		[backup, onCopyOffsite]
	);
	const select = useCallback(
		(checked: boolean) => onSelect(backup.id, checked),
		[backup.id, onSelect]
	);
	const inFlight = isBackupInFlight(backup);
	// Deleting a local copy needs the agent; a remote-only one does not.
	const canDelete = canDeleteBackup(backup, view);
	return (
		<TableRow data-state={selected ? "selected" : undefined}>
			<TableCell className="w-8 pr-0">
				<Checkbox
					aria-label={`Select ${backup.name}`}
					checked={selected}
					disabled={!canDelete}
					onCheckedChange={select}
				/>
			</TableCell>
			<TableCell className="max-w-0">
				<div className="truncate font-medium" title={backup.name}>
					{backup.name}
				</div>
				{backup.createdBy ? (
					<div className="truncate text-muted-foreground text-xs">
						by {backup.createdBy.name}
					</div>
				) : null}
				{backup.error ? (
					<div
						className="truncate text-destructive text-xs"
						title={backup.error}
					>
						{backup.error}
					</div>
				) : null}
			</TableCell>
			{showLocation ? (
				<TableCell>
					<LocationBadge backup={backup} />
				</TableCell>
			) : null}
			<TableCell>
				<Badge variant={STATUS_VARIANT[backup.status]}>
					{inFlight ? <Loader2 className="animate-spin" /> : null}
					{STATUS_LABELS[backup.status]}
				</Badge>
			</TableCell>
			<TableCell className="hidden text-right tabular-nums sm:table-cell">
				{backup.status === "ready" || backup.sizeBytes > 0
					? formatBytes(backup.sizeBytes)
					: "—"}
			</TableCell>
			<TableCell
				className="hidden text-muted-foreground md:table-cell"
				title={formatDateTime(backup.createdAt)}
			>
				{formatAgo(backup.createdAt)}
			</TableCell>
			<TableCell className="text-right">
				<div className="flex justify-end gap-1">
					{actions.copyOffsite ? (
						<Button
							aria-label={`Copy ${backup.name} offsite`}
							disabled={busy || copying}
							onClick={copy}
							size="xs"
							variant="ghost"
						>
							{copying ? <Loader2 className="animate-spin" /> : <CloudUpload />}
							<span className="hidden lg:inline">Copy offsite</span>
						</Button>
					) : null}
					{actions.download ? (
						<Button
							aria-label={`Download ${backup.name}`}
							nativeButton={false}
							render={
								<a
									download
									href={api.backups.downloadUrl(server.id, backup.id)}
								/>
							}
							size="icon-xs"
							variant="ghost"
						>
							<Download />
						</Button>
					) : null}
					<Button
						aria-label={`Restore ${backup.name}`}
						disabled={busy || !actions.restore}
						onClick={restore}
						size="xs"
						variant="outline"
					>
						<History /> <span className="hidden sm:inline">Restore</span>
					</Button>
					<Button
						aria-label={`Delete ${backup.name}`}
						disabled={busy || !canDelete}
						onClick={remove}
						size="icon-xs"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</TableCell>
		</TableRow>
	);
}

function SlotsMeter({ view }: { view: BackupsResponse }) {
	const { offsite } = view;
	if (!offsite.enabled) {
		return null;
	}
	const percent =
		offsite.slots > 0 ? (offsite.slotsUsed / offsite.slots) * 100 : 0;
	return (
		<div className="grid max-w-xs gap-1.5">
			<div className="flex items-center justify-between text-muted-foreground text-xs">
				<span>Offsite slots</span>
				<span className="tabular-nums">
					{offsite.slotsUsed} / {offsite.slots}
				</span>
			</div>
			<MeterBar percent={percent} />
			<p className="text-muted-foreground text-xs">
				Offsite copies are kept for {offsite.retentionDays} days.
			</p>
		</div>
	);
}

function DeleteDialogBody({
	backup,
	onDelete,
}: {
	backup: BackupRecordDto;
	onDelete: (scope: DeleteBackupScope) => void;
}) {
	const deleteLocal = useCallback(() => onDelete("local"), [onDelete]);
	const deleteRemote = useCallback(() => onDelete("remote"), [onDelete]);
	const deleteAll = useCallback(() => onDelete("all"), [onDelete]);
	if (backup.location !== "both") {
		return (
			<>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete "{backup.name}"?</AlertDialogTitle>
					<AlertDialogDescription>
						{backup.location === "remote"
							? "The offsite copy is permanently deleted."
							: "The backup archive is permanently deleted from the server's disk."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction onClick={deleteAll} variant="destructive">
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</>
		);
	}
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>Delete "{backup.name}"?</AlertDialogTitle>
				<AlertDialogDescription>
					This backup exists on the server and offsite. Free disk space by
					deleting only the local copy, or delete both.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<AlertDialogFooter className="flex-wrap">
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction onClick={deleteRemote} variant="outline">
					Offsite copy only
				</AlertDialogAction>
				<AlertDialogAction onClick={deleteLocal} variant="outline">
					Local copy only
				</AlertDialogAction>
				<AlertDialogAction onClick={deleteAll} variant="destructive">
					Delete both
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}

/** How many names the bulk delete confirmation lists before "and N more". */
const BULK_NAMES_SHOWN = 6;

function BulkDeleteDialogBody({
	backups,
	onDelete,
	selected,
	view,
}: {
	backups: readonly BackupRecordDto[];
	onDelete: (targets: BackupRecordDto[]) => void;
	selected: ReadonlySet<string>;
	view: BackupsResponse;
}) {
	const plan = bulkDeletePlan(backups, selected, view);
	const confirm = useCallback(
		() => onDelete(plan.targets),
		[onDelete, plan.targets]
	);
	const count = plan.targets.length;
	const more = count - BULK_NAMES_SHOWN;
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>
					Delete {count} backup{count === 1 ? "" : "s"}?
				</AlertDialogTitle>
				<AlertDialogDescription>
					They are permanently deleted. This frees{" "}
					{formatBytes(plan.localBytes)} on the server's disk
					{plan.offsiteCopies > 0
						? ` and removes ${plan.offsiteCopies} offsite cop${plan.offsiteCopies === 1 ? "y" : "ies"}`
						: ""}
					.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<ul className="grid gap-1 text-sm">
				{plan.targets.slice(0, BULK_NAMES_SHOWN).map((backup) => (
					<li className="flex justify-between gap-3" key={backup.id}>
						<span className="truncate">{backup.name}</span>
						<span className="shrink-0 text-muted-foreground tabular-nums">
							{formatAgo(backup.createdAt)}
						</span>
					</li>
				))}
				{more > 0 ? (
					<li className="text-muted-foreground">and {more} more</li>
				) : null}
			</ul>
			{plan.skipped.length > 0 ? (
				<p className="text-muted-foreground text-sm">
					{plan.skipped.length} selected backup
					{plan.skipped.length === 1 ? " is" : "s are"} busy or out of reach and
					will be kept.
				</p>
			) : null}
			<AlertDialogFooter>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction
					disabled={count === 0}
					onClick={confirm}
					variant="destructive"
				>
					Delete {count} backup{count === 1 ? "" : "s"}
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}

function CreateBackupForm({
	controls,
	view,
	disabled,
}: {
	controls: RefObject<CreateControls | null>;
	view: BackupsResponse;
	disabled: boolean;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const checkboxId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const [name, setName] = useState(defaultBackupName);
	const [offsite, setOffsite] = useState(true);
	const key = panelKeys.backups(server.id);
	const slotsFull = view.offsite.slotsUsed >= view.offsite.slots;
	const offerOffsite = view.offsite.enabled;
	const create = useMutation({
		mutationFn: (input: { name: string; offsite?: boolean }) =>
			api.backups.create(server.id, input),
		onError: (error) => toast.error(`Backup failed: ${errorMessage(error)}`),
		onSuccess: (record, input) => {
			if (record) {
				queryClient.setQueryData<BackupsResponse>(
					key,
					(prev) => mergeBackupRecord(prev, record).next
				);
			} else {
				queryClient.invalidateQueries({ queryKey: key });
			}
			toast.success(`Backup "${input.name}" started`);
			setName(defaultBackupName());
		},
	});
	const trimmed = name.trim();
	const nameValid = trimmed.length >= 1 && trimmed.length <= 100;
	const onNameChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const onOffsite = useCallback((checked: boolean) => setOffsite(checked), []);
	const pending = create.isPending;
	const { mutate } = create;
	const submit = useCallback(() => {
		if (!nameValid || pending || disabled) {
			return false;
		}
		mutate(
			offerOffsite
				? { name: trimmed, offsite: offsite && !slotsFull }
				: { name: trimmed }
		);
		return true;
	}, [
		disabled,
		mutate,
		nameValid,
		offerOffsite,
		offsite,
		pending,
		slotsFull,
		trimmed,
	]);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			submit();
		},
		[submit]
	);
	useEffect(() => {
		controls.current = {
			create: submit,
			focusName: () => {
				const input = inputRef.current;
				// The name field is hidden on narrow screens.
				if (!input || input.disabled || input.offsetParent === null) {
					return false;
				}
				input.focus();
				input.select();
				return true;
			},
		};
		return () => {
			controls.current = null;
		};
	}, [controls, submit]);
	return (
		<form
			className="flex flex-wrap items-center justify-end gap-2"
			onSubmit={onSubmit}
		>
			<Input
				aria-label="Backup name"
				className="hidden h-8 w-56 sm:block"
				disabled={disabled}
				maxLength={100}
				onChange={onNameChange}
				ref={inputRef}
				value={name}
			/>
			{offerOffsite ? (
				<div className="flex items-center gap-1.5">
					<Checkbox
						checked={offsite && !slotsFull}
						disabled={disabled || slotsFull}
						id={checkboxId}
						onCheckedChange={onOffsite}
					/>
					<Label
						className="font-normal text-xs"
						htmlFor={checkboxId}
						title={slotsFull ? "All offsite slots are used" : undefined}
					>
						Copy offsite
					</Label>
				</div>
			) : null}
			<Button
				disabled={!nameValid || create.isPending || disabled}
				title="Create backup (N)"
				type="submit"
			>
				{create.isPending ? <Loader2 className="animate-spin" /> : <Plus />}
				Create backup
			</Button>
		</form>
	);
}

function RestoreDialogBody({
	backup,
	backups,
	onRestore,
}: {
	backup: BackupRecordDto;
	backups: readonly BackupRecordDto[];
	onRestore: () => void;
}) {
	const impact = restoreImpact(backup, backups);
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>Restore "{backup.name}"?</AlertDialogTitle>
				<AlertDialogDescription>
					Made {formatDateTime(backup.createdAt)}
					{backup.sizeBytes > 0 ? `, ${formatBytes(backup.sizeBytes)}` : ""}.
					The server goes back to how it was then.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<ul className="grid list-disc gap-1.5 pl-5 text-sm">
				{backup.location === "remote" ? (
					<li>The offsite copy is downloaded to the server first.</li>
				) : null}
				<li>The server stops, then restarts when the restore is done.</li>
				<li>The current data folder is replaced with this backup.</li>
				<li>
					Everything changed in the last{" "}
					<span className="font-medium">{impact.lostSpan}</span> is lost.
				</li>
			</ul>
			<p className="text-muted-foreground text-sm">
				{impact.newer
					? `Your newest backup, "${impact.newer.name}", is ${impact.newer.age} old. Create a new one first if you want a way back to right now.`
					: "No backup is newer than this one, so there is no way back to how the server is now. Create a backup first if you might need it."}
			</p>
			<AlertDialogFooter>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction onClick={onRestore} variant="destructive">
					Restore and restart
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}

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
		<TableHead aria-sort={ariaSort(sort, sortKey)} className={className}>
			<button
				className="inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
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

function BackupsBody({
	backups,
	busy,
	copyingId,
	error,
	onClearSearch,
	onConfirm,
	onCopyOffsite,
	onSelect,
	onSelectAll,
	onSort,
	pending,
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
	onConfirm: (confirm: Confirm) => void;
	onCopyOffsite: (backup: BackupRecordDto) => void;
	onSelect: (id: string, on: boolean) => void;
	onSelectAll: (on: boolean) => void;
	onSort: (key: BackupSortKey) => void;
	pending: boolean;
	searching: boolean;
	selected: ReadonlySet<string>;
	showLocation: boolean;
	sort: BackupSort;
	view: BackupsResponse | undefined;
}) {
	if (pending) {
		return (
			<div className="space-y-2">
				<Skeleton className="h-10" />
				<Skeleton className="h-10" />
			</div>
		);
	}
	if (!view) {
		return (
			<p className="text-muted-foreground text-sm">
				Couldn't load backups: {errorMessage(error)}
			</p>
		);
	}
	if (backups.length === 0) {
		return searching ? (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>No backups match your search</EmptyTitle>
					<EmptyDescription>
						Search looks at the name, who made it, where it is kept and its
						status.
					</EmptyDescription>
				</EmptyHeader>
				<Button onClick={onClearSearch} size="sm" variant="outline">
					Clear search
				</Button>
			</Empty>
		) : (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>No backups yet</EmptyTitle>
					<EmptyDescription>
						Full snapshots of your data folder.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	}
	const selectable = backups
		.filter((backup) => canDeleteBackup(backup, view))
		.map((backup) => backup.id);
	const allState = selectAllState(selected, selectable);
	return (
		<Table containerClassName="rounded-xl bg-card [&_tr]:border-border/50">
			<TableHeader>
				<TableRow>
					<TableHead className="w-8 pr-0">
						<Checkbox
							aria-label="Select all backups"
							checked={allState === "all"}
							disabled={selectable.length === 0}
							indeterminate={allState === "some"}
							onCheckedChange={onSelectAll}
						/>
					</TableHead>
					<SortHead label="Name" onSort={onSort} sort={sort} sortKey="name" />
					{showLocation ? <TableHead>Location</TableHead> : null}
					<TableHead>Status</TableHead>
					<SortHead
						className="hidden text-right sm:table-cell"
						label="Size"
						onSort={onSort}
						sort={sort}
						sortKey="size"
					/>
					<SortHead
						className="hidden md:table-cell"
						label="Created"
						onSort={onSort}
						sort={sort}
						sortKey="created"
					/>
					<TableHead className="text-right">
						<span className="sr-only">Actions</span>
					</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{backups.map((backup) => (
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
						view={view}
					/>
				))}
			</TableBody>
		</Table>
	);
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the tab shell wires list, selection and bulk actions; logic lives in lib/panel/backups-pro.ts
function BackupsPanel() {
	const { server } = usePanel();
	const features = useFeatures();
	const queryClient = useQueryClient();
	const [confirm, setConfirm] = useState<Confirm>(null);
	const [search, setSearch] = useState("");
	const [sort, setSort] = useState<BackupSort>(DEFAULT_BACKUP_SORT);
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	const searchRef = useRef<HTMLInputElement>(null);
	const createControls = useRef<CreateControls | null>(null);
	const key = panelKeys.backups(server.id);

	const query = useQuery({
		queryFn: () => api.backups.list(server.id),
		queryKey: key,
		// Live frames update the list; poll slowly while something is in flight.
		refetchInterval: (q) =>
			q.state.data?.backups.some(isBackupInFlight) ? POLL_WHILE_BUSY_MS : false,
	});

	const restore = useMutation({
		mutationFn: (backup: BackupRecordDto) =>
			api.backups.restore(server.id, backup.id),
		onError: (error) => toast.error(`Restore failed: ${errorMessage(error)}`),
		onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
		onSuccess: (_data, backup) =>
			toast.success(
				backup.location === "remote"
					? `Downloading "${backup.name}", then restoring. The server will restart.`
					: `Restoring "${backup.name}". The server will restart.`
			),
	});
	const remove = useMutation({
		mutationFn: ({
			backup,
			scope,
		}: {
			backup: BackupRecordDto;
			scope: DeleteBackupScope;
		}) =>
			api.backups.delete(
				server.id,
				backup.id,
				backup.location === "local" ? undefined : scope
			),
		onError: (error) => toast.error(`Delete failed: ${errorMessage(error)}`),
		onSuccess: (_data, { backup, scope }) => {
			queryClient.setQueryData<BackupsResponse>(key, (prev) =>
				removeBackupLocally(prev, backup.id, scope)
			);
			toast.success(`Deleted "${backup.name}"`);
		},
	});
	// One at a time: each local delete is a call to the server's agent.
	const bulkRemove = useMutation({
		mutationFn: async (targets: BackupRecordDto[]) => {
			let deleted = 0;
			let failed = 0;
			for (const backup of targets) {
				try {
					// biome-ignore lint/performance/noAwaitInLoops: deletes run one at a time so the agent is not flooded
					await api.backups.delete(
						server.id,
						backup.id,
						backup.location === "local" ? undefined : "all"
					);
					queryClient.setQueryData<BackupsResponse>(key, (prev) =>
						removeBackupLocally(prev, backup.id, "all")
					);
					deleted += 1;
				} catch {
					failed += 1;
				}
			}
			return { deleted, failed };
		},
		onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
		onSuccess: ({ deleted, failed }) => {
			const text = bulkDeleteResultText(deleted, failed);
			if (failed > 0) {
				toast.error(text);
			} else {
				toast.success(text);
			}
		},
	});
	const copyOffsite = useMutation({
		mutationFn: (backup: BackupRecordDto) =>
			api.backups.offsite(server.id, backup.id),
		onError: (error) =>
			toast.error(`Could not copy offsite: ${errorMessage(error)}`),
		onSuccess: (record) => {
			queryClient.setQueryData<BackupsResponse>(
				key,
				(prev) => mergeBackupRecord(prev, record).next
			);
			toast.success(`Copying "${record.name}" offsite`);
		},
	});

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
	const onSearch = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setSearch(event.target.value),
		[]
	);
	const clearSearch = useCallback(() => setSearch(""), []);
	const onSearchKey = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Escape") {
				if (event.currentTarget.value) {
					setSearch("");
				} else {
					event.currentTarget.blur();
				}
			}
		},
		[]
	);
	const onSort = useCallback(
		(sortKey: BackupSortKey) =>
			setSort((current) => nextBackupSort(current, sortKey)),
		[]
	);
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
	const newBackup = useCallback(() => {
		const controls = createControls.current;
		if (!controls) {
			return false;
		}
		return controls.focusName() || controls.create();
	}, []);

	const showLocation =
		features.offsiteBackups || all.some((b) => b.location !== "local");
	const busy =
		restore.isPending ||
		remove.isPending ||
		bulkRemove.isPending ||
		all.some((b) => b.status === "restoring" || b.status === "fetching");
	const totals = backupTotals(all);
	const unavailable = features.offsiteBackups
		? offsiteUnavailableText(view?.offsite.reason ?? null)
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
		n: newBackup,
	});
	useEffect(() => shortcutStore.register(SHORTCUTS), []);

	const newestReady = useMemo(
		() =>
			sortBackupsBy(
				all.filter((backup) => backup.status === "ready"),
				DEFAULT_BACKUP_SORT
			)[0] ?? null,
		[all]
	);
	const canRestoreNewest =
		newestReady !== null &&
		view !== undefined &&
		backupActions(newestReady, view).restore &&
		!busy;
	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [
			{
				disabled: !agentOnline,
				hint: agentOnline ? undefined : "The server is asleep",
				icon: <Plus />,
				id: "backups-create",
				keywords: "new snapshot save",
				label: "Create a backup now",
				run: () => {
					createControls.current?.create();
				},
				shortcut: ["N"],
			},
			{
				icon: <Search />,
				id: "backups-search",
				keywords: "find filter",
				label: "Search backups",
				run: () => {
					// The palette gives focus back as it closes; go after that.
					window.setTimeout(focusSearch, 80);
				},
				shortcut: ["F"],
			},
		];
		if (newestReady) {
			list.push({
				disabled: !canRestoreNewest,
				hint: newestReady.name,
				icon: <History />,
				id: "backups-restore-newest",
				keywords: "roll back undo latest",
				label: "Restore the newest backup",
				run: () => setConfirm({ backup: newestReady, kind: "restore" }),
			});
		}
		if (selectedCount > 0) {
			list.push({
				disabled: busy,
				icon: <Trash2 />,
				id: "backups-delete-selected",
				keywords: "remove bulk",
				label: `Delete ${selectedCount} selected backup${selectedCount === 1 ? "" : "s"}`,
				run: () => setConfirm({ kind: "bulk" }),
			});
		}
		return list;
	}, [
		agentOnline,
		busy,
		canRestoreNewest,
		focusSearch,
		newestReady,
		selectedCount,
	]);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Backups",
				id: "backups",
				order: 20,
			}),
		[commands]
	);

	return (
		<div className="grid gap-4">
			{agentOnline ? null : (
				<Alert>
					<Moon />
					<AlertTitle>Server asleep: offsite backups only</AlertTitle>
					<AlertDescription>
						Local backups live on the server and are listed from the last time
						it was awake. Wake the server to create or restore a backup; offsite
						copies can still be downloaded or deleted.
					</AlertDescription>
				</Alert>
			)}
			<Card variant="plain">
				<CardHeader>
					<CardTitle>Backups</CardTitle>
					<CardDescription>
						<span className="tabular-nums">
							{backupCountLabel(backups.length, totals.count)} ·{" "}
							{formatBytes(totals.localBytes)} used on the server's disk
							{view?.offsite.enabled
								? ` · ${view.offsite.slotsUsed} of ${view.offsite.slots} offsite slots`
								: ""}
							{totals.failed > 0 ? ` · ${totals.failed} failed` : ""}
						</span>
						{unavailable ? (
							<span className="mt-1 block">{unavailable}</span>
						) : null}
					</CardDescription>
					<CardAction>
						{view ? (
							<CreateBackupForm
								controls={createControls}
								disabled={!agentOnline}
								view={view}
							/>
						) : null}
					</CardAction>
				</CardHeader>
				<CardContent className="grid gap-4">
					{view ? <SlotsMeter view={view} /> : null}
					{totals.count > 0 ? (
						<div className="flex min-h-8 flex-wrap items-center gap-2">
							<div className="relative w-full sm:w-64">
								<Search
									aria-hidden
									className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
								/>
								<Input
									aria-label="Search backups"
									className="h-8 pr-8 pl-8"
									onChange={onSearch}
									onKeyDown={onSearchKey}
									placeholder="Search backups"
									ref={searchRef}
									value={search}
								/>
								{search ? (
									<button
										aria-label="Clear search"
										className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
										onClick={clearSearch}
										type="button"
									>
										<X className="size-3.5" />
									</button>
								) : (
									<Keys
										className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex"
										keys={["F"]}
									/>
								)}
							</div>
							{selectedCount > 0 ? (
								<div
									aria-live="polite"
									className="flex items-center gap-2 sm:ml-auto"
								>
									<span className="text-muted-foreground text-sm tabular-nums">
										{selectedCount} selected
									</span>
									<Button
										disabled={busy}
										onClick={askBulkDelete}
										size="sm"
										variant="destructive"
									>
										<Trash2 /> Delete
									</Button>
									<Button onClick={clearSelection} size="sm" variant="ghost">
										Clear
									</Button>
								</div>
							) : null}
						</div>
					) : null}
					<BackupsBody
						backups={backups}
						busy={busy}
						copyingId={
							copyOffsite.isPending ? (copyOffsite.variables?.id ?? null) : null
						}
						error={query.error}
						onClearSearch={clearSearch}
						onConfirm={setConfirm}
						onCopyOffsite={onCopyOffsite}
						onSelect={onSelect}
						onSelectAll={onSelectAll}
						onSort={onSort}
						pending={query.isPending}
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
