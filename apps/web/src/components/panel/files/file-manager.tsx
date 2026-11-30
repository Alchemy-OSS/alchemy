"use client";

import type { FileEntry } from "@alchemy/shared/protocol";
import { Button } from "@alchemy/ui/components/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuTrigger,
} from "@alchemy/ui/components/context-menu";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderUp, RefreshCw, Upload } from "lucide-react";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { filesFromInput } from "@/lib/panel/dropped-files";
import {
	editorReturnDir,
	type RememberedFileSearch,
	rememberFileSearch,
	restoredFileSearch,
} from "@/lib/panel/file-search";
import {
	actionTargets,
	clearSelected,
	EMPTY_SELECTION,
	type FileListCommand,
	type ListSelection,
	moveCursor,
	selectAll,
	selectionSummary,
	selectRangeTo,
	setCursor,
	sortEntries,
	toggleSelected,
	typeAheadIndex,
} from "@/lib/panel/files-list";
import {
	BULK_DOWNLOAD_MAX,
	childToward,
	type FileClipboard,
	parsePathInput,
	quickAccessFiles,
	type TransferItem,
	visibleRecentFiles,
} from "@/lib/panel/files-ops";
import { formatBytes } from "@/lib/panel/format";
import {
	dirname,
	filesHref,
	isArchive,
	joinPath,
	normalizePath,
	parseLineParam,
} from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";
import { useUploads } from "@/lib/panel/use-uploads";
import { type ShortcutGroup, shortcutStore } from "@/lib/shortcuts";

import { usePanel } from "../panel-context";
import {
	type BulkActionKey,
	BulkMenuItems,
	type EntryActionKey,
	EntryMenuItems,
} from "./file-actions";
import { ClipboardBar, SelectionBar } from "./file-bars";
import { type FileDialogState, FileDialogs } from "./file-dialogs";
import { FileEditor } from "./file-editor";
import {
	EMPTY_FILE_SEARCH,
	FileSearchBox,
	FileSearchResults,
	type FileSearchState,
} from "./file-search";
import { FileTable, type FileTableHandlers } from "./file-table";
import {
	BackgroundMenuItems,
	PathBar,
	QuickAccess,
	WriteMenus,
} from "./file-toolbar";
import { UploadQueue } from "./upload-queue";
import { useFileDrag } from "./use-file-drag";
import {
	revealRow,
	useFileListKeys,
	useLatest,
	useListSelection,
} from "./use-file-list";
import { useFileOps, useTransfer } from "./use-file-ops";
import { useFilePalette } from "./use-file-palette";
import {
	type RecentFiles,
	useRecentFiles,
	useStoredSort,
} from "./use-files-prefs";

/** Gap between the downloads that one "Download" click starts. */
const DOWNLOAD_STAGGER_MS = 400;

function triggerDownload(url: string) {
	const a = document.createElement("a");
	a.href = url;
	a.rel = "noopener";
	a.click();
}

function emptyFolderText(canWrite: boolean): string {
	return canWrite
		? "This folder is empty. Drop files or folders here to upload."
		: "This folder is empty.";
}

function useDirectoryInput() {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		// Not in React's attribute types; enables folder picking.
		ref.current?.setAttribute("webkitdirectory", "");
		ref.current?.setAttribute("directory", "");
	}, []);
	return ref;
}

function ListSkeleton() {
	return (
		<div className="space-y-2 p-3">
			{["a", "b", "c", "d", "e"].map((k) => (
				<Skeleton className="h-8 bg-background" key={k} />
			))}
		</div>
	);
}

function ListProblem({
	dir,
	error,
	onRetry,
	onUp,
}: {
	dir: string;
	error: unknown;
	onRetry: () => void;
	onUp: () => void;
}) {
	return (
		<div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
			<p className="text-muted-foreground text-sm">
				Couldn't list /{dir}: {errorMessage(error)}
			</p>
			<div className="flex gap-2">
				{dir ? (
					<Button onClick={onUp} size="sm" variant="outline">
						<FolderUp /> Up one level
					</Button>
				) : null}
				<Button onClick={onRetry} size="sm">
					<RefreshCw /> Retry
				</Button>
			</div>
		</div>
	);
}

function cursorOn(path: string): ListSelection {
	return { ...EMPTY_SELECTION, anchor: path, cursor: path };
}

function fileShortcuts(canWrite: boolean): ShortcutGroup {
	return {
		heading: "Files",
		id: "files",
		items: [
			{ keys: ["↑", "↓"], label: "Move through the list" },
			{ keys: ["Enter"], label: "Open the file or folder" },
			{ keys: ["Backspace"], label: "Up one folder" },
			{ keys: ["abc"], label: "Type a name to jump to it" },
			{ keys: ["Space"], label: "Select the row" },
			{ keys: ["Shift", "↓"], label: "Select a range" },
			{ keys: ["Ctrl", "A"], label: "Select all" },
			{ keys: ["Esc"], label: "Clear the selection" },
			...(canWrite
				? [
						{ keys: ["F2"], label: "Rename" },
						{ keys: ["Del"], label: "Delete" },
						{ keys: ["Ctrl", "X"], label: "Cut" },
						{ keys: ["Ctrl", "C"], label: "Copy" },
						{ keys: ["Ctrl", "V"], label: "Paste into the open folder" },
					]
				: []),
			{ keys: ["Ctrl", "F"], label: "Search files" },
			{ keys: ["Ctrl", "Shift", "G"], label: "Go to a path" },
		],
		order: 100,
	};
}

/** Directory browser with upload, multi-select and file operations. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the browser composes upload, selection and file operations hooks
function FileBrowser({
	dir,
	base,
	onOpenFile,
	initialSearch,
	onSearchChange,
	clipboard,
	onClipboardChange,
	recent,
	initialCursor,
}: {
	dir: string;
	base: string;
	onOpenFile: (path: string) => void;
	/** Search restored when coming back from a result opened in the editor. */
	initialSearch: FileSearchState;
	onSearchChange: (state: FileSearchState) => void;
	/** Files cut or copied; lives above so it survives opening a file. */
	clipboard: FileClipboard | null;
	onClipboardChange: (clipboard: FileClipboard | null) => void;
	recent: RecentFiles;
	/** Row the cursor starts on: the file whose editor was just closed. */
	initialCursor: string | null;
}) {
	const { server, can, game } = usePanel();
	const canWrite = can("files.write");
	const router = useRouter();
	const queryClient = useQueryClient();
	const { refresh, run } = useFileOps(server.id);
	const listing = useQuery({
		queryFn: () => api.files.list(server.id, dir),
		queryKey: panelKeys.files(server.id, dir),
	});

	const [sort, onSort] = useStoredSort();
	const entries = listing.data?.entries;
	const visible = useMemo(
		() => sortEntries(entries ?? [], sort),
		[entries, sort]
	);
	const order = useMemo(() => visible.map((entry) => entry.path), [visible]);
	const [selection, setSelection] = useListSelection(
		dir,
		order,
		entries !== undefined,
		initialCursor
	);

	const [fileSearch, setFileSearchState] =
		useState<FileSearchState>(initialSearch);
	const setFileSearch = useCallback(
		(next: FileSearchState) => {
			setFileSearchState(next);
			onSearchChange(next);
		},
		[onSearchChange]
	);
	const searching = fileSearch.text.trim() !== "";
	const [dialog, setDialog] = useState<FileDialogState | null>(null);
	const [renaming, setRenaming] = useState<string | null>(null);
	const [contextEntry, setContextEntry] = useState<FileEntry | null>(null);
	const [contextBulk, setContextBulk] = useState(false);
	const [pathEditing, setPathEditing] = useState(false);
	const [pasting, setPasting] = useState(false);
	const containerRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const folderInputRef = useDirectoryInput();
	/** Row to focus once it is on screen. */
	const pendingFocus = useRef<string | null>(initialCursor);
	/** Row to put the cursor on after the next change of folder. */
	const wantCursor = useRef<string | null>(null);
	const latest = useLatest({ clipboard, order, selection, visible });

	// Reset selection and search when navigating (not on mount, so a
	// search restored after closing the editor survives).
	const shownDir = useRef(dir);
	useEffect(() => {
		if (shownDir.current === dir) {
			return;
		}
		// Back in a parent folder, the cursor rests on the folder you left.
		const cursor = wantCursor.current ?? childToward(dir, shownDir.current);
		shownDir.current = dir;
		wantCursor.current = null;
		pendingFocus.current = cursor;
		setSelection(cursor === null ? EMPTY_SELECTION : cursorOn(cursor));
		setRenaming(null);
		setFileSearch(EMPTY_FILE_SEARCH);
	}, [dir, setFileSearch, setSelection]);

	// Keyboard moves take the focus along, so Tab continues from the cursor.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `order` and `renaming` say when the row may have appeared.
	useEffect(() => {
		const path = pendingFocus.current;
		if (path === null) {
			return;
		}
		if (path !== selection.cursor) {
			pendingFocus.current = null;
		} else if (renaming === null && revealRow(containerRef.current, path)) {
			pendingFocus.current = null;
		}
	}, [selection.cursor, order, renaming]);

	const onUploadsSettled = useCallback(
		(dirs: string[]) => refresh([dir, ...dirs, ...dirs.map(dirname)]),
		[dir, refresh]
	);
	const uploads = useUploads(server.id, onUploadsSettled);

	// Warn before closing the tab mid-upload.
	useEffect(() => {
		if (!uploads.active) {
			return;
		}
		const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [uploads.active]);

	const navigate = useCallback(
		(path: string) =>
			router.push(filesHref(base, { path }) as Route, { scroll: false }),
		[base, router]
	);
	const goUp = useCallback(() => navigate(dirname(dir)), [dir, navigate]);

	const openEntry = useCallback(
		(entry: FileEntry) => {
			if (entry.type === "directory") {
				navigate(entry.path);
			} else if (entry.editable) {
				onOpenFile(entry.path);
			} else if (canWrite && isArchive(entry.name)) {
				setDialog({ entry, kind: "extract" });
			} else {
				triggerDownload(api.files.downloadUrl(server.id, entry.path));
			}
		},
		[canWrite, navigate, onOpenFile, server.id]
	);

	/** Change the selection; with `focus` the cursor row takes the focus. */
	const select = useCallback(
		(next: ListSelection, focus = false) => {
			if (focus) {
				pendingFocus.current = next.cursor;
			}
			setSelection(next);
		},
		[setSelection]
	);

	const renameRecent = recent.rename;
	const onMoved = useCallback(
		(items: readonly TransferItem[]) => {
			for (const item of items) {
				renameRecent(item.from, item.to);
			}
		},
		[renameRecent]
	);
	const transfer = useTransfer(server.id, onMoved);
	const { dropTarget, endRows, listZone, rowZone, startRows, uploading } =
		useFileDrag({ canWrite, dir, enqueue: uploads.enqueue, transfer });

	const setClipboard = useCallback(
		(mode: FileClipboard["mode"], paths: string[]) => {
			if (paths.length > 0) {
				onClipboardChange({ mode, paths });
			}
		},
		[onClipboardChange]
	);
	const clearClipboard = useCallback(
		() => onClipboardChange(null),
		[onClipboardChange]
	);
	const paste = useCallback(async () => {
		const clip = latest.current.clipboard;
		if (!(clip && canWrite)) {
			return;
		}
		setPasting(true);
		const ok = await transfer(clip.paths, dir, clip.mode);
		setPasting(false);
		if (ok && clip.mode === "move") {
			onClipboardChange(null);
		}
	}, [canWrite, dir, latest, onClipboardChange, transfer]);

	const downloadMany = useCallback(
		(paths: string[]) => {
			const chosen = new Set(paths);
			const picked = latest.current.visible.filter((entry) =>
				chosen.has(entry.path)
			);
			const files = picked.filter((entry) => entry.type !== "directory");
			if (files.length < picked.length || files.length > BULK_DOWNLOAD_MAX) {
				toast.message(
					`Folders and more than ${BULK_DOWNLOAD_MAX} files download as one archive`,
					canWrite
						? {
								action: {
									label: "Compress",
									onClick: () => setDialog({ kind: "compress", paths }),
								},
							}
						: undefined
				);
				return;
			}
			for (const [index, file] of files.entries()) {
				window.setTimeout(
					() => triggerDownload(api.files.downloadUrl(server.id, file.path)),
					index * DOWNLOAD_STAGGER_MS
				);
			}
		},
		[canWrite, latest, server.id]
	);

	const onBulk = useCallback(
		(key: BulkActionKey) => {
			const paths = actionTargets(
				latest.current.selection,
				latest.current.order
			);
			if (paths.length === 0) {
				return;
			}
			switch (key) {
				case "download":
					downloadMany(paths);
					return;
				case "cut":
					setClipboard("move", paths);
					return;
				case "clip":
					setClipboard("copy", paths);
					return;
				default:
					setDialog({ kind: key, paths });
			}
		},
		[downloadMany, latest, setClipboard]
	);

	const onAction = useCallback(
		(key: EntryActionKey, entry: FileEntry) => {
			switch (key) {
				case "open":
					navigate(entry.path);
					return;
				case "edit":
					onOpenFile(entry.path);
					return;
				case "download":
					triggerDownload(api.files.downloadUrl(server.id, entry.path));
					return;
				case "rename":
					select(setCursor(latest.current.selection, entry.path));
					setRenaming(entry.path);
					return;
				case "cut":
					setClipboard("move", [entry.path]);
					return;
				case "clip":
					setClipboard("copy", [entry.path]);
					return;
				case "copy-path":
					navigator.clipboard
						.writeText(`/${entry.path}`)
						.then(() => toast.success("Path copied"))
						.catch(() => toast.error("Couldn't copy the path"));
					return;
				case "extract":
				case "chmod":
					setDialog({ entry, kind: key });
					return;
				default:
					setDialog({ kind: key, paths: [entry.path] });
			}
		},
		[latest, navigate, onOpenFile, select, server.id, setClipboard]
	);

	const onRenameCommit = useCallback(
		async (entry: FileEntry, name: string) => {
			const parent = dirname(entry.path);
			const to = joinPath(parent, name);
			const ok = await run(() => api.files.rename(server.id, entry.path, to), {
				dirs: [parent],
				error: "Rename failed",
			});
			if (ok) {
				renameRecent(entry.path, to);
				setRenaming(null);
				select(setCursor(latest.current.selection, to), true);
			}
			return ok;
		},
		[latest, renameRecent, run, select, server.id]
	);
	const onRenameCancel = useCallback(() => {
		pendingFocus.current = latest.current.selection.cursor;
		setRenaming(null);
	}, [latest]);

	const handlers = useMemo<FileTableHandlers>(
		() => ({
			onAction,
			onContext: (entry) => {
				setContextEntry(entry);
				const { selected } = latest.current.selection;
				setContextBulk(
					entry !== null && selected.size > 1 && selected.has(entry.path)
				);
				// A right click on a row outside the selection is about that row.
				if (entry !== null) {
					setSelection((prev) =>
						prev.selected.has(entry.path)
							? setCursor(prev, entry.path)
							: cursorOn(entry.path)
					);
				}
			},
			onCursor: (path) =>
				setSelection((prev) =>
					prev.cursor === path ? prev : setCursor(prev, path)
				),
			onDragEnd: endRows,
			onDragStart: (entry, event) => {
				const state = latest.current;
				startRows(
					state.selection.selected.has(entry.path)
						? actionTargets(state.selection, state.order)
						: [entry.path],
					event
				);
			},
			onOpen: openEntry,
			onRange: (path) =>
				setSelection((prev) => selectRangeTo(prev, latest.current.order, path)),
			onRenameCancel,
			onRenameCommit,
			onSort,
			onToggle: (path, checked) =>
				setSelection((prev) => toggleSelected(prev, path, checked)),
			onToggleAll: (checked) =>
				setSelection((prev) =>
					checked ? selectAll(prev, latest.current.order) : clearSelected(prev)
				),
			onUp: goUp,
		}),
		[
			goUp,
			endRows,
			latest,
			onAction,
			onRenameCancel,
			onRenameCommit,
			onSort,
			openEntry,
			setSelection,
			startRows,
		]
	);

	const clearSelection = useCallback(
		() => setSelection(clearSelected),
		[setSelection]
	);
	const selectEverything = useCallback(
		() => setSelection((prev) => selectAll(prev, latest.current.order)),
		[latest, setSelection]
	);
	const closeDialog = useCallback(() => setDialog(null), []);
	const dropRecent = recent.drop;
	const onDeleted = useCallback(
		(paths: string[]) => dropRecent(paths),
		[dropRecent]
	);

	/** Go to a typed path: a folder opens, a file opens in the editor. */
	const goToPath = useCallback(
		async (text: string) => {
			setPathEditing(false);
			const target = parsePathInput(text);
			if (target === dir) {
				return;
			}
			if (target === "") {
				navigate("");
				return;
			}
			const parent = dirname(target);
			try {
				const data = await queryClient.fetchQuery({
					queryFn: () => api.files.list(server.id, parent),
					queryKey: panelKeys.files(server.id, parent),
				});
				const entry = data.entries.find((item) => item.path === target);
				if (!entry) {
					toast.error(`Nothing at /${target}`);
				} else if (entry.type === "directory") {
					navigate(target);
				} else if (entry.editable) {
					onOpenFile(target);
				} else if (parent === dir) {
					select(cursorOn(target), true);
				} else {
					wantCursor.current = target;
					navigate(parent);
				}
			} catch (error) {
				toast.error(`Couldn't open /${target}: ${errorMessage(error)}`);
			}
		},
		[dir, navigate, onOpenFile, queryClient, select, server.id]
	);
	const openPathBox = useCallback(() => setPathEditing(true), []);

	const runCommand = useCallback(
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one flat switch over the keys of the list.
		(command: FileListCommand, typed: string): boolean => {
			const { clipboard: clip, order: paths, selection: sel } = latest.current;
			const targets = () => actionTargets(sel, paths);
			switch (command.type) {
				case "move":
					if (paths.length === 0) {
						return false;
					}
					select(moveCursor(sel, paths, command.move, command.extend), true);
					return true;
				case "open": {
					const entry = latest.current.visible.find(
						(item) => item.path === sel.cursor
					);
					if (!entry) {
						return false;
					}
					openEntry(entry);
					return true;
				}
				case "parent":
					if (!dir) {
						return false;
					}
					goUp();
					return true;
				case "toggle":
					if (sel.cursor === null) {
						return false;
					}
					select(toggleSelected(sel, sel.cursor), true);
					return true;
				case "select-all":
					select(selectAll(sel, paths));
					return true;
				case "delete":
					if (!canWrite || targets().length === 0) {
						return false;
					}
					setDialog({ kind: "delete", paths: targets() });
					return true;
				case "rename":
					if (!canWrite || sel.cursor === null) {
						return false;
					}
					setRenaming(sel.cursor);
					return true;
				case "copy":
				case "cut":
					if (!canWrite || targets().length === 0) {
						return false;
					}
					setClipboard(command.type === "cut" ? "move" : "copy", targets());
					return true;
				case "paste":
					if (!(clip && canWrite)) {
						return false;
					}
					paste();
					return true;
				case "escape":
					if (sel.selected.size > 0) {
						select(clearSelected(sel));
						return true;
					}
					if (clip) {
						onClipboardChange(null);
						return true;
					}
					return false;
				case "filter":
					searchRef.current?.focus();
					searchRef.current?.select();
					return true;
				case "go-to-path":
					setPathEditing(true);
					return true;
				default: {
					const names = latest.current.visible.map((item) => item.name);
					const current = sel.cursor === null ? -1 : paths.indexOf(sel.cursor);
					const path = paths[typeAheadIndex(names, typed, current)];
					if (path !== undefined) {
						select(setCursor(sel, path), true);
					}
					return true;
				}
			}
		},
		[
			canWrite,
			dir,
			goUp,
			latest,
			onClipboardChange,
			openEntry,
			paste,
			select,
			setClipboard,
		]
	);
	useFileListKeys(
		containerRef,
		!searching && dialog === null && entries !== undefined,
		runCommand
	);

	const shortcuts = useMemo(() => fileShortcuts(canWrite), [canWrite]);
	useEffect(() => shortcutStore.register(shortcuts), [shortcuts]);

	const onRefresh = useCallback(() => listing.refetch(), [listing]);
	const openNewFile = useCallback(() => setDialog({ kind: "new-file" }), []);
	const openNewFolder = useCallback(
		() => setDialog({ kind: "new-folder" }),
		[]
	);
	const openPull = useCallback(() => setDialog({ kind: "pull" }), []);
	const pickFiles = useCallback(() => fileInputRef.current?.click(), []);
	const pickFolder = useCallback(
		() => folderInputRef.current?.click(),
		[folderInputRef]
	);
	const onInputChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => {
			uploads.enqueue(filesFromInput(event.target.files), dir);
			event.target.value = "";
		},
		[dir, uploads]
	);

	const quick = useMemo(() => quickAccessFiles(game), [game]);
	const recentShown = useMemo(
		() => visibleRecentFiles(recent.paths, quick),
		[quick, recent.paths]
	);

	useFilePalette({
		canWrite,
		onGoToPath: openPathBox,
		onNewFile: openNewFile,
		onNewFolder: openNewFolder,
		onOpenFile,
		onUpload: pickFiles,
		quick,
	});

	const onBackgroundContext = useCallback((event: React.MouseEvent) => {
		if (!(event.target as HTMLElement).closest("tbody tr")) {
			setContextEntry(null);
			setContextBulk(false);
		}
	}, []);

	const summary = useMemo(
		() => selectionSummary(visible, selection.selected),
		[selection.selected, visible]
	);
	const onlySelected =
		summary.count === 1
			? visible.find((entry) => selection.selected.has(entry.path))
			: undefined;
	const extractable =
		onlySelected?.type === "file" && isArchive(onlySelected.name)
			? onlySelected
			: null;
	const onExtract = useCallback(() => {
		if (extractable) {
			setDialog({ entry: extractable, kind: "extract" });
		}
	}, [extractable]);
	const cutPaths = useMemo(
		() => new Set(clipboard?.mode === "move" ? clipboard.paths : []),
		[clipboard]
	);
	const totalSize = (entries ?? []).reduce(
		(sum, e) => sum + (e.type === "file" ? e.size : 0),
		0
	);
	const showClipboard = clipboard !== null && canWrite;
	const bars =
		summary.count > 0 || showClipboard ? (
			<>
				{summary.count > 0 ? (
					<SelectionBar
						canWrite={canWrite}
						onAction={onBulk}
						onClear={clearSelection}
						onExtract={extractable && canWrite ? onExtract : null}
						summary={summary}
					/>
				) : null}
				{showClipboard ? (
					<ClipboardBar
						clipboard={clipboard}
						onClear={clearClipboard}
						onPaste={paste}
						pasting={pasting}
					/>
				) : null}
			</>
		) : undefined;

	let body: React.ReactNode;
	if (listing.isPending) {
		body = <ListSkeleton />;
	} else if (listing.isError) {
		body = (
			<ListProblem
				dir={dir}
				error={listing.error}
				onRetry={onRefresh}
				onUp={goUp}
			/>
		);
	} else {
		body = (
			<>
				<FileTable
					bars={bars}
					canWrite={canWrite}
					cutPaths={cutPaths}
					dir={dir}
					dropTarget={dropTarget}
					entries={visible}
					handlers={handlers}
					renaming={renaming}
					selection={selection}
					showParent={dir !== ""}
					sort={sort}
				/>
				{visible.length === 0 ? (
					<div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-muted-foreground text-sm">
						<Upload className="size-6" />
						{emptyFolderText(canWrite)}
					</div>
				) : null}
			</>
		);
	}

	return (
		<div className="space-y-3">
			<div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
				{/* Rows can be dropped on a folder of the breadcrumb. */}
				<div className="flex min-w-0 flex-1" {...rowZone}>
					<PathBar
						base={base}
						dir={dir}
						dropTarget={dropTarget}
						editing={pathEditing}
						onEditingChange={setPathEditing}
						onGo={goToPath}
					/>
				</div>
				<div className="flex min-w-0 items-center gap-1.5">
					<FileSearchBox
						inputRef={searchRef}
						onChange={setFileSearch}
						state={fileSearch}
					/>
					{canWrite ? (
						<WriteMenus
							onNewFile={openNewFile}
							onNewFolder={openNewFolder}
							onPickFiles={pickFiles}
							onPickFolder={pickFolder}
							onPull={openPull}
						/>
					) : null}
					<Button
						aria-label="Refresh"
						disabled={listing.isFetching}
						onClick={onRefresh}
						size="icon-sm"
						variant="ghost"
					>
						<RefreshCw className={cn(listing.isFetching && "animate-spin")} />
					</Button>
				</div>
			</div>
			<QuickAccess base={base} quick={quick} recent={recentShown} />

			<input
				className="hidden"
				multiple
				onChange={onInputChange}
				ref={fileInputRef}
				type="file"
			/>
			<input
				className="hidden"
				multiple
				onChange={onInputChange}
				ref={folderInputRef}
				type="file"
			/>

			{searching ? (
				<FileSearchResults
					base={base}
					dir={dir}
					onChange={setFileSearch}
					serverId={server.id}
					state={fileSearch}
				/>
			) : null}
			<ContextMenu>
				<ContextMenuTrigger
					className="relative block select-auto overflow-clip rounded-xl bg-card"
					hidden={searching}
					onContextMenu={onBackgroundContext}
					{...listZone}
				>
					<div ref={containerRef}>{body}</div>
					{uploading ? (
						<div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-xl bg-background/80 ring-2 ring-foreground ring-inset backdrop-blur-[1px]">
							<Upload className="size-6 text-foreground" />
							<p className="font-medium text-sm">Drop to upload to /{dir}</p>
							<p className="text-muted-foreground text-xs">
								Folders keep their structure
							</p>
						</div>
					) : null}
				</ContextMenuTrigger>
				<ContextMenuContent className="w-52">
					{contextEntry && contextBulk ? (
						<BulkMenuItems canDownload={summary.files > 0} onAction={onBulk} />
					) : null}
					{contextEntry && !contextBulk ? (
						<EntryMenuItems
							entry={contextEntry}
							onAction={onAction}
							variant="context"
						/>
					) : null}
					{contextEntry ? null : (
						<BackgroundMenuItems
							canWrite={canWrite}
							onNewFile={openNewFile}
							onNewFolder={openNewFolder}
							onPaste={showClipboard ? paste : null}
							onPickFiles={pickFiles}
							onPickFolder={pickFolder}
							onPull={openPull}
							onRefresh={onRefresh}
							onSelectAll={selectEverything}
						/>
					)}
				</ContextMenuContent>
			</ContextMenu>

			{entries ? (
				<p className="text-muted-foreground text-xs">
					{entries.length} item{entries.length === 1 ? "" : "s"} ·{" "}
					{formatBytes(totalSize)} in files
					<span className="hidden sm:inline">
						{" "}
						· right-click for more actions · press ? for the keys
					</span>
				</p>
			) : null}

			<FileDialogs
				dir={dir}
				onClose={closeDialog}
				onCreatedFile={onOpenFile}
				onDeleted={onDeleted}
				onTransfer={transfer}
				serverId={server.id}
				state={dialog}
			/>
			<UploadQueue
				items={uploads.items}
				onClear={uploads.clearFinished}
				onDismiss={uploads.dismiss}
				onRetry={uploads.retry}
				onRetryFailed={uploads.retryFailed}
			/>
		</div>
	);
}

/** Files tab: browser or editor depending on the `edit` search param. */
export function FileManager() {
	const { server, basePath } = usePanel();
	const router = useRouter();
	const searchParams = useSearchParams();
	const base = `${basePath}/files`;
	const dir = normalizePath(searchParams.get("path") ?? "");
	const editParam = searchParams.get("edit");
	const editPath = editParam ? normalizePath(editParam) : null;
	const line = parseLineParam(searchParams.get("line"));

	const parentListing = useQuery({
		enabled: editPath !== null,
		queryFn: () => api.files.list(server.id, dirname(editPath ?? "")),
		queryKey: panelKeys.files(server.id, dirname(editPath ?? "")),
	});

	const openFile = useCallback(
		(path: string) =>
			router.push(
				filesHref(base, { edit: path, path: dirname(path) }) as Route,
				{
					scroll: false,
				}
			),
		[base, router]
	);
	// FileManager stays mounted while `?edit` toggles, so the last search
	// survives opening a result and comes back when the editor closes.
	const [lastSearch, setLastSearch] =
		useState<RememberedFileSearch<FileSearchState> | null>(null);
	const onSearchChange = useCallback(
		(state: FileSearchState) => setLastSearch(rememberFileSearch(dir, state)),
		[dir]
	);
	// So do the cut or copied files, and the file that was open last.
	const [clipboard, setClipboard] = useState<FileClipboard | null>(null);
	const [lastOpened, setLastOpened] = useState<string | null>(null);
	const recent = useRecentFiles(server.id);
	const addRecent = recent.add;
	useEffect(() => {
		if (editPath !== null) {
			addRecent(editPath);
			setLastOpened(editPath);
		}
	}, [addRecent, editPath]);
	const closeEditor = useCallback(
		() =>
			router.push(
				filesHref(base, {
					path: editorReturnDir(lastSearch, editPath, dir),
				}) as Route,
				{ scroll: false }
			),
		[base, dir, editPath, lastSearch, router]
	);

	if (editPath) {
		const entry = parentListing.data?.entries.find((e) => e.path === editPath);
		return (
			<FileEditor
				entry={entry}
				key={editPath}
				line={line}
				onClose={closeEditor}
				path={editPath}
				serverId={server.id}
			/>
		);
	}
	return (
		<FileBrowser
			base={base}
			clipboard={clipboard}
			dir={dir}
			initialCursor={
				lastOpened !== null && dirname(lastOpened) === dir ? lastOpened : null
			}
			initialSearch={restoredFileSearch(lastSearch, dir, EMPTY_FILE_SEARCH)}
			onClipboardChange={setClipboard}
			onOpenFile={openFile}
			onSearchChange={onSearchChange}
			recent={recent}
		/>
	);
}
