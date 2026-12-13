"use client";

import type { ConfigFormMatch } from "@alchemy/shared/config-forms/forms";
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
import { Input } from "@alchemy/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import {
	ArrowLeft,
	Code,
	Download,
	Info,
	ListChecks,
	Loader2,
	RotateCw,
	Save,
	Search,
	TriangleAlert,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { basename, dirname, filesHref } from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";

import { useUnsavedChangesGuard } from "../navigation-guard";
import { usePanel, usePanelNavigation } from "../panel-context";
import { usePanelActions } from "../use-panel-actions";
import { ConfigFieldRow, rowDomId } from "./config-field-row";
import {
	buildRows,
	FORM_GROUPS,
	type FormEdits,
	filterRows,
	keysNeedingRestart,
	setEdit,
	workingText,
} from "./form-model";
import { RawConfigEditor } from "./raw-config-editor";

type View = "form" | "text";

function downloadFile(serverId: string, path: string) {
	const a = document.createElement("a");
	a.href = api.files.downloadUrl(serverId, path);
	a.rel = "noopener";
	a.click();
}

/** Warning on a file the game writes again on every start (CS2 server.cfg). */
function ReplacedOnStartNotice({
	basePath,
	lasting,
}: {
	basePath: string;
	lasting: NonNullable<ConfigFormMatch["replacedOnStart"]>;
}) {
	const { navigate } = usePanelNavigation();
	const open = useCallback(
		() =>
			navigate(
				filesHref(`${basePath}/files`, {
					edit: lasting.lastingPath,
					path: dirname(lasting.lastingPath),
				})
			),
		[basePath, lasting.lastingPath, navigate]
	);
	return (
		<div className="flex flex-col gap-2 bg-amber-500/10 px-3 py-2.5 text-sm sm:flex-row sm:items-center">
			<TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
			<p className="flex-1">
				The server replaces this file every time it starts, so changes here are
				lost on restart. Put lasting changes in {lasting.lastingLabel}.
			</p>
			<Button onClick={open} size="sm" variant="outline">
				Open {lasting.lastingLabel}
			</Button>
		</div>
	);
}

/** Shown after a save that changed settings the game reads only on start. */
function RestartNotice({
	count,
	onDismiss,
}: {
	count: number;
	onDismiss: () => void;
}) {
	const { server, can } = usePanel();
	const { power, busy } = usePanelActions(server);
	const running = server.powerState === "running";
	const restart = useCallback(() => {
		power.mutate("restart", { onSuccess: onDismiss });
	}, [onDismiss, power]);
	return (
		<div className="flex flex-col gap-2 bg-primary/5 px-3 py-2.5 text-sm sm:flex-row sm:items-center">
			<Info className="size-4 shrink-0 text-muted-foreground" />
			<p className="flex-1">
				{count === 1
					? "1 saved setting takes effect after a restart."
					: `${count} saved settings take effect after a restart.`}
				{running ? null : " Changes apply the next time the server starts."}
			</p>
			<div className="flex gap-1">
				{running && can("power") ? (
					<Button disabled={busy} onClick={restart} size="sm">
						{power.isPending ? (
							<Loader2 className="animate-spin" />
						) : (
							<RotateCw />
						)}
						Restart to apply
					</Button>
				) : null}
				<Button
					aria-label="Dismiss"
					onClick={onDismiss}
					size="icon-sm"
					variant="ghost"
				>
					<X />
				</Button>
			</div>
		</div>
	);
}

function SearchBox({
	value,
	onChange,
}: {
	value: string;
	onChange: (value: string) => void;
}) {
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(event.target.value),
		[onChange]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onChange("");
				event.currentTarget.blur();
			}
		},
		[onChange]
	);
	return (
		<div className="relative w-full sm:max-w-xs">
			<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
			<Input
				aria-label="Search settings"
				className="pl-8"
				onChange={onInput}
				onKeyDown={onKeyDown}
				placeholder="Search settings"
				type="search"
				value={value}
			/>
		</div>
	);
}

/**
 * Form view of a game config file (server.properties, server.cfg) with a
 * switch to the text view. Saving writes the file through the files API and
 * changes only the lines of the settings that changed.
 */
export function ConfigFormEditor({
	serverId,
	path,
	initial,
	match,
	onClose,
}: {
	serverId: string;
	path: string;
	initial: string;
	match: ConfigFormMatch;
	onClose: () => void;
}) {
	const { schema, replacedOnStart } = match;
	const queryClient = useQueryClient();
	const { can, game, basePath } = usePanel();
	const canWrite = can("files.write");

	const [saved, setSaved] = useState(initial);
	const [draft, setDraft] = useState(initial);
	const [edits, setEdits] = useState<FormEdits>({});
	const [view, setView] = useState<View>("form");
	// Remounts the text view with the latest text each time it opens.
	const [textVersion, setTextVersion] = useState(0);
	const [query, setQuery] = useState("");
	const [saving, setSaving] = useState(false);
	// Saved keys that the game reads only on start, until a restart.
	const [restartKeys, setRestartKeys] = useState<string[]>([]);
	const [confirmClose, setConfirmClose] = useState(false);

	const working = useMemo(
		() => workingText(schema, draft, edits),
		[draft, edits, schema]
	);
	const dirty = canWrite && working !== saved;
	useUnsavedChangesGuard(`config-form:${path}`, dirty, basename(path));

	const rows = useMemo(
		() => buildRows(schema, saved, draft, edits),
		[draft, edits, saved, schema]
	);
	const visible = useMemo(() => filterRows(rows, query), [query, rows]);
	const changedCount = rows.filter((row) => row.changed).length;
	const firstError = rows.find((row) => row.error !== null);

	const onFieldChange = useCallback(
		(key: string, value: string) =>
			setEdits((current) => setEdit(schema, draft, current, key, value)),
		[draft, schema]
	);

	const showForm = useCallback(() => setView("form"), []);
	const showText = useCallback(() => {
		// Fold form edits into the text so the text view shows them.
		setDraft(working);
		setEdits({});
		setTextVersion((v) => v + 1);
		setView("text");
	}, [working]);

	const save = useCallback(async () => {
		if (saving || !canWrite || working === saved) {
			return;
		}
		if (firstError) {
			setView("form");
			setQuery("");
			toast.error("Some settings need fixing before you can save.");
			requestAnimationFrame(() =>
				document
					.getElementById(rowDomId(firstError.key))
					?.scrollIntoView({ behavior: "smooth", block: "center" })
			);
			return;
		}
		setSaving(true);
		const snapshot = working;
		try {
			await api.files.write(serverId, path, snapshot);
			const needRestart = keysNeedingRestart(schema, saved, snapshot);
			setSaved(snapshot);
			setDraft(snapshot);
			setEdits({});
			setRestartKeys((keys) => [...new Set([...keys, ...needRestart])]);
			queryClient.setQueryData(panelKeys.fileContent(serverId, path), {
				content: snapshot,
				size: new Blob([snapshot]).size,
			});
			queryClient.invalidateQueries({
				queryKey: panelKeys.files(serverId, dirname(path)),
			});
			toast.success(`Saved ${basename(path)}`);
		} catch (saveError) {
			toast.error(`Save failed: ${errorMessage(saveError)}`);
		} finally {
			setSaving(false);
		}
	}, [
		canWrite,
		firstError,
		path,
		queryClient,
		saved,
		saving,
		schema,
		serverId,
		working,
	]);

	const saveRef = useRef(save);
	useEffect(() => {
		saveRef.current = save;
	}, [save]);
	const saveFromEditor = useCallback(() => {
		saveRef.current();
	}, []);

	// Ctrl/Cmd+S anywhere on the page while the form is open.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
				event.preventDefault();
				saveRef.current();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	// Warn before leaving the page with unsaved edits.
	useEffect(() => {
		if (!dirty) {
			return;
		}
		const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [dirty]);

	const requestClose = useCallback(() => {
		if (dirty) {
			setConfirmClose(true);
		} else {
			onClose();
		}
	}, [dirty, onClose]);
	const discard = useCallback(() => {
		setConfirmClose(false);
		onClose();
	}, [onClose]);
	const onDownload = useCallback(
		() => downloadFile(serverId, path),
		[path, serverId]
	);
	const onSaveClick = useCallback(() => {
		save();
	}, [save]);
	const dismissRestart = useCallback(() => setRestartKeys([]), []);

	const groups = FORM_GROUPS.map((group) => ({
		group,
		rows: visible.filter((row) => row.group === group),
	})).filter((entry) => entry.rows.length > 0);

	return (
		<div className="flex flex-col rounded-md border">
			<div className="flex flex-wrap items-center gap-2 rounded-t-md bg-muted/50 px-2 py-2">
				<Button
					aria-label="Back to files"
					onClick={requestClose}
					size="icon-sm"
					variant="ghost"
				>
					<ArrowLeft />
				</Button>
				<div className="min-w-0 grow basis-[calc(100%-3rem)] sm:basis-0">
					<div className="truncate font-medium text-sm">{schema.title}</div>
					<div className="truncate text-muted-foreground text-xs">/{path}</div>
				</div>
				<div className="flex items-center gap-2">
					{canWrite ? null : <Badge variant="outline">read-only</Badge>}
					{dirty ? (
						<Badge variant="secondary">
							{changedCount > 0 ? `${changedCount} unsaved` : "Unsaved"}
						</Badge>
					) : null}
				</div>
				<div className="ml-auto flex items-center gap-1">
					<div className="flex rounded-md border p-0.5">
						<Button
							aria-pressed={view === "form"}
							onClick={showForm}
							size="xs"
							variant={view === "form" ? "secondary" : "ghost"}
						>
							<ListChecks /> Form
						</Button>
						<Button
							aria-pressed={view === "text"}
							onClick={showText}
							size="xs"
							variant={view === "text" ? "secondary" : "ghost"}
						>
							<Code /> Text
						</Button>
					</div>
					<Button
						onClick={onDownload}
						size="icon-sm"
						title="Download"
						variant="ghost"
					>
						<Download />
					</Button>
					{canWrite ? (
						<Button disabled={!dirty || saving} onClick={onSaveClick} size="sm">
							{saving ? <Loader2 className="animate-spin" /> : <Save />}
							Save
							<kbd className="ml-1 hidden font-sans text-[10px] opacity-70 sm:inline">
								Ctrl+S
							</kbd>
						</Button>
					) : null}
				</div>
			</div>

			{replacedOnStart ? (
				<ReplacedOnStartNotice basePath={basePath} lasting={replacedOnStart} />
			) : null}
			{restartKeys.length > 0 && !dirty ? (
				<RestartNotice count={restartKeys.length} onDismiss={dismissRestart} />
			) : null}

			{view === "text" ? (
				<RawConfigEditor
					initial={draft}
					key={textVersion}
					onChange={setDraft}
					onSave={saveFromEditor}
					path={path}
					readOnly={!canWrite}
					serverId={serverId}
				/>
			) : (
				<div className="flex flex-col gap-4 p-3">
					<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
						<SearchBox onChange={setQuery} value={query} />
						<p className="text-muted-foreground text-xs">
							{canWrite
								? "Changes are saved to the file when you press Save."
								: "You can look at these settings but not change them."}
						</p>
					</div>
					{groups.length === 0 ? (
						<p className="py-10 text-center text-muted-foreground text-sm">
							No settings match "{query.trim()}". Press Esc to clear the search.
						</p>
					) : null}
					{groups.map(({ group, rows: groupRows }) => (
						<section aria-label={group} className="grid gap-1" key={group}>
							<h3 className="px-3 font-medium text-muted-foreground text-xs uppercase tracking-wide">
								{group}
							</h3>
							{group === "Other settings" ? (
								<p className="px-3 text-muted-foreground text-xs">
									Settings in this file that this form doesn't describe. They
									are kept as they are unless you change them.
								</p>
							) : null}
							<div className="grid gap-1 md:grid-cols-2">
								{groupRows.map((row) => (
									<ConfigFieldRow
										basePath={basePath}
										game={game}
										key={row.key}
										onChange={onFieldChange}
										readOnly={!canWrite}
										row={row}
										schema={schema}
									/>
								))}
							</div>
						</section>
					))}
				</div>
			)}

			<AlertDialog onOpenChange={setConfirmClose} open={confirmClose}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
						<AlertDialogDescription>
							Your changes to {basename(path)} haven't been saved.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Keep editing</AlertDialogCancel>
						<AlertDialogAction onClick={discard} variant="destructive">
							Discard
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
