"use client";

import {
	MAX_SCHEDULES_PER_SERVER,
	type ScheduleDto,
	type SchedulesResponse,
} from "@alchemy/shared/schedules";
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
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { Input } from "@alchemy/ui/components/input";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronRight,
	Copy,
	Loader2,
	Pause,
	Pencil,
	Play,
	Plus,
	Search,
	ShieldOff,
	Trash2,
	Users,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { api } from "@/lib/api";
import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { errorMessage } from "@/lib/errors";
import { browserTimeZone, describeCron } from "@/lib/panel/cron";
import { formatAgo, formatDateTime } from "@/lib/panel/format";
import { panelKeys } from "@/lib/panel/queries";
import {
	mergeSchedule,
	RUN_STATUS_VARIANT,
	scheduleCreatorLabel,
	scheduleDisabledReason,
	stepSummary,
} from "@/lib/panel/schedule-steps";
import type { TemplateOption } from "@/lib/panel/schedule-templates";
import {
	duplicateScheduleInput,
	filterSchedules,
	nextRunText,
} from "@/lib/panel/schedules-pro";
import { shortcutStore } from "@/lib/shortcuts";

import { usePageKeys } from "../backups/use-page-keys";
import { usePanel } from "../panel-context";
import { PermissionGate } from "../state-screens";
import { NextRuns, useNow } from "./next-runs";
import {
	ScheduleEditor,
	type TemplateSelection,
	templateSelection,
} from "./schedule-editor";
import { TemplateList, useTemplateOptions } from "./template-picker";

type Editor = {
	schedule: ScheduleDto | null;
	template?: TemplateSelection | null;
} | null;

const SHORTCUTS = {
	heading: "Schedules",
	id: "schedules",
	items: [
		{ keys: ["N"], label: "New schedule" },
		{ keys: ["F"], label: "Search schedules" },
	],
	order: 100,
} as const;

function LastRun({ schedule }: { schedule: ScheduleDto }) {
	const run = schedule.lastRun;
	if (!run) {
		return <span className="text-muted-foreground text-xs">Never run</span>;
	}
	return (
		<Collapsible>
			<div className="flex flex-wrap items-center gap-2 text-xs">
				<Badge className="capitalize" variant={RUN_STATUS_VARIANT[run.status]}>
					{run.status === "running" ? (
						<Loader2 className="animate-spin" />
					) : null}
					{run.status}
				</Badge>
				<span
					className="text-muted-foreground"
					title={formatDateTime(run.startedAt)}
				>
					{run.trigger === "manual" ? "Run manually" : "Ran"}{" "}
					{formatAgo(run.startedAt)}
				</span>
				{run.reason === "creator_lost_permission" ? (
					<span className="text-muted-foreground">
						· skipped: creator lost permission
					</span>
				) : null}
				{run.log ? (
					<CollapsibleTrigger
						render={
							<Button
								className="group/log h-6 px-1.5"
								size="xs"
								variant="ghost"
							/>
						}
					>
						<ChevronRight className="transition-transform group-data-[panel-open]/log:rotate-90" />
						Log
					</CollapsibleTrigger>
				) : null}
			</div>
			{run.log ? (
				<CollapsibleContent>
					<pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-black p-3 font-mono text-[11px] text-neutral-200 leading-relaxed">
						{run.log}
					</pre>
				</CollapsibleContent>
			) : null}
		</Collapsible>
	);
}

/** "Next run: in 3 hours · Today 04:00", with the runs after it one click away. */
function NextRun({ now, schedule }: { now: number; schedule: ScheduleDto }) {
	const viewerZone = useMemo(browserTimeZone, []);
	if (!schedule.enabled) {
		return (
			<p className="text-muted-foreground text-xs">
				Next run: <span className="text-foreground">paused</span>
			</p>
		);
	}
	const next = nextRunText(
		schedule.nextRunAt,
		schedule.timezone,
		viewerZone,
		now
	);
	if (!next) {
		return (
			<p className="text-muted-foreground text-xs">
				Next run: <span className="text-foreground">not planned</span>
			</p>
		);
	}
	return (
		<Collapsible>
			<p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
				<span>
					Next run:{" "}
					<span
						className="text-foreground"
						title={formatDateTime(schedule.nextRunAt)}
					>
						{next.relative}
					</span>{" "}
					· {next.when}
					{next.zoned ? ` your time (${next.zoned})` : ""}
				</span>
				<CollapsibleTrigger
					render={
						<Button
							className="group/next h-6 px-1.5"
							size="xs"
							variant="ghost"
						/>
					}
				>
					<ChevronRight className="transition-transform group-data-[panel-open]/next:rotate-90" />
					Next 5 runs
				</CollapsibleTrigger>
			</p>
			<CollapsibleContent>
				<div className="mt-1.5 mb-1 rounded-md bg-background px-3 py-2">
					<NextRuns
						cron={schedule.cron}
						now={now}
						timezone={schedule.timezone}
					/>
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}

function ScheduleItem({
	canDuplicate,
	duplicating,
	now,
	schedule,
	onDuplicate,
	onEdit,
	onDelete,
}: {
	canDuplicate: boolean;
	duplicating: boolean;
	now: number;
	schedule: ScheduleDto;
	onDuplicate: (schedule: ScheduleDto) => void;
	onEdit: (schedule: ScheduleDto) => void;
	onDelete: (schedule: ScheduleDto) => void;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const key = panelKeys.schedules(server.id);
	const setSchedule = useCallback(
		(next: ScheduleDto) =>
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				mergeSchedule(prev, next)
			),
		[key, queryClient]
	);
	const toggle = useMutation({
		mutationFn: (next: boolean) =>
			api.schedules.update(server.id, schedule.id, { enabled: next }),
		onError: (error) => toast.error(`Could not update: ${errorMessage(error)}`),
		onSuccess: setSchedule,
	});
	const run = useMutation({
		mutationFn: () => api.schedules.run(server.id, schedule.id),
		onError: (error) => toast.error(`Run failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			setSchedule(next);
			toast.success(`Running "${schedule.name}"`);
		},
	});
	const onToggle = useCallback(
		(checked: boolean) => toggle.mutate(checked),
		[toggle]
	);
	const onRun = useCallback(() => run.mutate(), [run]);
	const edit = useCallback(() => onEdit(schedule), [onEdit, schedule]);
	const remove = useCallback(() => onDelete(schedule), [onDelete, schedule]);
	const duplicate = useCallback(
		() => onDuplicate(schedule),
		[onDuplicate, schedule]
	);
	const running = schedule.lastRun?.status === "running";
	const summary = describeCron(schedule.cron);
	const disabledReason = scheduleDisabledReason(schedule);
	const creator = scheduleCreatorLabel(schedule);
	const enabled = toggle.isPending
		? Boolean(toggle.variables)
		: schedule.enabled;

	return (
		<li className="grid gap-3 rounded-xl bg-card p-4">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start">
				<div className="min-w-0 flex-1 space-y-1">
					<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
						{schedule.name}
						{schedule.onlyWhenEmpty ? (
							<Badge title="Only runs when nobody is online" variant="outline">
								<Users /> empty only
							</Badge>
						) : null}
						{disabledReason ? (
							<Badge variant="destructive">
								<ShieldOff /> {disabledReason}
							</Badge>
						) : null}
					</p>
					{disabledReason ? (
						<p className="text-muted-foreground text-xs">
							Whoever created this schedule no longer has every permission its
							steps need, so it was switched off. Review the steps and turn it
							back on to resume.
						</p>
					) : null}
					<p className="text-muted-foreground text-xs">
						{summary ?? <code className="font-mono">{schedule.cron}</code>}
						{summary ? (
							<code className="ml-1.5 font-mono text-[11px] opacity-70">
								{schedule.cron}
							</code>
						) : null}{" "}
						· {schedule.timezone.replaceAll("_", " ")}
						{creator ? ` · ${creator}` : null}
					</p>
					<NextRun now={now} schedule={schedule} />
					<p className="mt-1 text-muted-foreground text-xs">
						{schedule.steps
							.map((step, index) => `${index + 1}. ${stepSummary(step)}`)
							.join("  →  ")}
					</p>
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<Switch
						aria-label={enabled ? "Disable schedule" : "Enable schedule"}
						checked={enabled}
						disabled={toggle.isPending}
						onCheckedChange={onToggle}
					/>
					<Button
						disabled={running || run.isPending}
						onClick={onRun}
						size="sm"
						variant="outline"
					>
						{running || run.isPending ? (
							<Loader2 className="animate-spin" />
						) : (
							<Play />
						)}
						Run now
					</Button>
					<Button
						aria-label={`Edit ${schedule.name}`}
						onClick={edit}
						size="icon-sm"
						title="Edit"
						variant="ghost"
					>
						<Pencil />
					</Button>
					<Button
						aria-label={`Duplicate ${schedule.name}`}
						disabled={!canDuplicate || duplicating}
						onClick={duplicate}
						size="icon-sm"
						title={
							canDuplicate
								? "Duplicate (the copy starts paused)"
								: "All schedules are used"
						}
						variant="ghost"
					>
						{duplicating ? <Loader2 className="animate-spin" /> : <Copy />}
					</Button>
					<Button
						aria-label={`Delete ${schedule.name}`}
						disabled={running}
						onClick={remove}
						size="icon-sm"
						title="Delete"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</div>
			<LastRun schedule={schedule} />
		</li>
	);
}

function SchedulesPanel() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const key = panelKeys.schedules(server.id);
	const query = useQuery({
		queryFn: () => api.schedules.list(server.id),
		queryKey: key,
		// Live `schedule` frames keep it fresh; poll while a run is in progress.
		refetchInterval: (q) =>
			q.state.data?.schedules.some((s) => s.lastRun?.status === "running")
				? 5000
				: 60_000,
	});
	const [editor, setEditor] = useState<Editor>(null);
	const [deleting, setDeleting] = useState<ScheduleDto | null>(null);
	const [search, setSearch] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);
	const now = useNow();
	const remove = useMutation({
		mutationFn: (schedule: ScheduleDto) =>
			api.schedules.delete(server.id, schedule.id),
		onError: (error) => toast.error(`Delete failed: ${errorMessage(error)}`),
		onSuccess: (_data, schedule) => {
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				prev
					? { schedules: prev.schedules.filter((s) => s.id !== schedule.id) }
					: prev
			);
			toast.success(`Deleted "${schedule.name}"`);
		},
	});

	const schedules = useMemo(
		() =>
			[...(query.data?.schedules ?? [])].sort((a, b) =>
				a.createdAt.localeCompare(b.createdAt)
			),
		[query.data]
	);
	const shown = useMemo(
		() => filterSchedules(schedules, search),
		[schedules, search]
	);

	const openNew = useCallback(() => setEditor({ schedule: null }), []);
	const onEdit = useCallback(
		(schedule: ScheduleDto) => setEditor({ schedule }),
		[]
	);
	const duplicate = useMutation({
		mutationFn: (schedule: ScheduleDto) =>
			api.schedules.create(
				server.id,
				duplicateScheduleInput(schedule, schedules)
			),
		onError: (error) =>
			toast.error(`Could not duplicate: ${errorMessage(error)}`),
		onSuccess: (copy) => {
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				mergeSchedule(prev, copy)
			);
			toast.success(`Created "${copy.name}", paused`, {
				action: { label: "Edit", onClick: () => onEdit(copy) },
			});
		},
	});
	// Run and pause from the command palette (the rows have their own buttons).
	const runNow = useMutation({
		mutationFn: (schedule: ScheduleDto) =>
			api.schedules.run(server.id, schedule.id),
		onError: (error) => toast.error(`Run failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				mergeSchedule(prev, next)
			);
			toast.success(`Running "${next.name}"`);
		},
	});
	const setEnabled = useMutation({
		mutationFn: (schedule: ScheduleDto) =>
			api.schedules.update(server.id, schedule.id, {
				enabled: !schedule.enabled,
			}),
		onError: (error) => toast.error(`Could not update: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				mergeSchedule(prev, next)
			);
			toast.success(
				next.enabled ? `Turned on "${next.name}"` : `Paused "${next.name}"`
			);
		},
	});

	const closeEditor = useCallback(() => setEditor(null), []);
	const onDelete = useCallback(
		(schedule: ScheduleDto) => setDeleting(schedule),
		[]
	);
	const onDeleteOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setDeleting(null);
		}
	}, []);
	const confirmDelete = useCallback(() => {
		if (deleting) {
			remove.mutate(deleting);
		}
		setDeleting(null);
	}, [deleting, remove]);
	const runDuplicate = duplicate.mutate;
	const onDuplicate = useCallback(
		(schedule: ScheduleDto) => runDuplicate(schedule),
		[runDuplicate]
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
	const focusSearch = useCallback(() => {
		const input = searchRef.current;
		if (!input) {
			return false;
		}
		input.focus();
		input.select();
		return true;
	}, []);

	const full = schedules.length >= MAX_SCHEDULES_PER_SERVER;
	const remaining = MAX_SCHEDULES_PER_SERVER - schedules.length;
	const templates = useTemplateOptions(remaining);
	const onTemplate = useCallback(
		(option: TemplateOption) =>
			setEditor({ schedule: null, template: templateSelection(option) }),
		[]
	);

	const editorOpen = editor !== null;
	usePageKeys({
		f: focusSearch,
		n: () => {
			if (full || editorOpen) {
				return false;
			}
			setEditor({ schedule: null });
			return true;
		},
	});
	useEffect(() => shortcutStore.register(SHORTCUTS), []);

	const runFromPalette = runNow.mutate;
	const toggleFromPalette = setEnabled.mutate;
	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [
			{
				disabled: full,
				hint: full ? "All schedules are used" : undefined,
				icon: <Plus />,
				id: "schedules-new",
				keywords: "create add task cron timer",
				label: "New schedule",
				run: () => setEditor({ schedule: null }),
				shortcut: ["N"],
			},
		];
		if (schedules.length > 0) {
			list.push({
				icon: <Search />,
				id: "schedules-search",
				keywords: "find filter",
				label: "Search schedules",
				run: () => {
					// The palette gives focus back as it closes; go after that.
					window.setTimeout(focusSearch, 80);
				},
				shortcut: ["F"],
			});
		}
		for (const schedule of schedules) {
			list.push({
				disabled: schedule.lastRun?.status === "running",
				icon: <Play />,
				id: `schedules-run-${schedule.id}`,
				keywords: "schedule start trigger",
				label: `Run now: ${schedule.name}`,
				run: () => runFromPalette(schedule),
			});
			list.push({
				icon: schedule.enabled ? <Pause /> : <Play />,
				id: `schedules-toggle-${schedule.id}`,
				keywords: "schedule enable disable resume",
				label: schedule.enabled
					? `Pause: ${schedule.name}`
					: `Turn on: ${schedule.name}`,
				run: () => toggleFromPalette(schedule),
			});
		}
		return list;
	}, [focusSearch, full, runFromPalette, schedules, toggleFromPalette]);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Schedules",
				id: "schedules",
				order: 20,
			}),
		[commands]
	);

	let body: React.ReactNode;
	if (query.isPending) {
		body = (
			<div className="space-y-3">
				<Skeleton className="h-20" />
				<Skeleton className="h-20" />
			</div>
		);
	} else if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load schedules: {errorMessage(query.error)}
			</p>
		);
	} else if (schedules.length === 0) {
		body = (
			<div className="space-y-8">
				<div>
					<p className="font-medium text-sm">No schedules yet</p>
					<p className="mt-1 text-muted-foreground text-sm">
						Automate restarts, backups and overnight sleep.
					</p>
				</div>
				<TemplateList onPick={onTemplate} options={templates} />
			</div>
		);
	} else if (shown.length === 0) {
		body = (
			<div className="rounded-xl bg-card py-8 text-center">
				<p className="font-medium text-sm">No schedules match your search</p>
				<p className="mt-1 text-muted-foreground text-sm">
					Search looks at the name, the steps, when it runs and who made it.
				</p>
				<Button
					className="mt-3"
					onClick={clearSearch}
					size="sm"
					variant="outline"
				>
					Clear search
				</Button>
			</div>
		);
	} else {
		body = (
			<ul className="grid gap-2">
				{shown.map((schedule) => (
					<ScheduleItem
						canDuplicate={!full}
						duplicating={
							duplicate.isPending && duplicate.variables?.id === schedule.id
						}
						key={schedule.id}
						now={now}
						onDelete={onDelete}
						onDuplicate={onDuplicate}
						onEdit={onEdit}
						schedule={schedule}
					/>
				))}
			</ul>
		);
	}

	return (
		<section aria-labelledby="schedules-heading" className="space-y-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-medium text-base" id="schedules-heading">
						Schedules
					</h2>
					<p className="text-muted-foreground text-sm tabular-nums">
						{schedules.length} of {MAX_SCHEDULES_PER_SERVER} used
						{search.trim() && schedules.length > 0
							? ` · ${shown.length} shown`
							: ""}
					</p>
				</div>
				<div className="flex w-full items-center gap-2 sm:w-auto">
					{schedules.length > 0 ? (
						<div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
							<Search
								aria-hidden
								className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
							/>
							<Input
								aria-label="Search schedules"
								className="h-8 pr-8 pl-8"
								onChange={onSearch}
								onKeyDown={onSearchKey}
								placeholder="Search schedules"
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
					) : null}
					<Button
						className="ml-auto"
						disabled={full}
						onClick={openNew}
						size="sm"
						title="New schedule (N)"
					>
						<Plus /> New schedule
					</Button>
				</div>
			</div>
			{body}
			{editor ? (
				<ScheduleEditor
					key={editor.schedule?.id ?? editor.template?.id ?? "new"}
					onClose={closeEditor}
					open
					remaining={remaining}
					schedule={editor.schedule}
					template={editor.template ?? null}
				/>
			) : null}
			<AlertDialog onOpenChange={onDeleteOpenChange} open={deleting !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
						<AlertDialogDescription>
							The schedule and its run history are removed. Running steps can't
							be deleted until they finish.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={confirmDelete} variant="destructive">
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</section>
	);
}

/** Schedules tab (F2). Works while hibernated: schedules can wake the server. */
export function SchedulesTab() {
	return (
		<PermissionGate permission="schedules">
			<SchedulesPanel />
		</PermissionGate>
	);
}
