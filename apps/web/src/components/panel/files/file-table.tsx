"use client";

import type { FileEntry } from "@alchemy/shared/protocol";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Input } from "@alchemy/ui/components/input";
import {
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowDown, ArrowUp, CornerLeftUp, MoreHorizontal } from "lucide-react";
import { memo, type ReactNode, useCallback, useRef, useState } from "react";
import { isImeComposing } from "@/lib/ime";
import type { ListSelection, SortKey, SortState } from "@/lib/panel/files-list";
import { formatAgo, formatBytes, formatDateTime } from "@/lib/panel/format";
import { dirname, modeToString, validateFileName } from "@/lib/panel/paths";
import { useDirWarmup } from "./dir-navigation";
import { type EntryActionKey, EntryMenuItems } from "./file-actions";
import { FileIcon } from "./file-icon";

/** Row of the table the element belongs to (`data-row-path`). */
export const ROW_PATH_ATTR = "data-row-path";
/** Folder that a drop on the element goes into (`data-drop-path`). */
export const DROP_PATH_ATTR = "data-drop-path";

/** Everything a row can ask of the browser. Keep the object stable. */
export interface FileTableHandlers {
	onAction: (key: EntryActionKey, entry: FileEntry) => void;
	onContext: (entry: FileEntry | null) => void;
	/** A plain click on a row: move the keyboard cursor there. */
	onCursor: (path: string) => void;
	onDragEnd: () => void;
	onDragStart: (entry: FileEntry, event: React.DragEvent) => void;
	onOpen: (entry: FileEntry) => void;
	/** Shift + click: select from the last row touched to this one. */
	onRange: (path: string) => void;
	onRenameCancel: () => void;
	/** Resolves false when the rename failed and the name stays editable. */
	onRenameCommit: (entry: FileEntry, name: string) => Promise<boolean>;
	onSort: (key: SortKey) => void;
	onToggle: (path: string, checked?: boolean) => void;
	onToggleAll: (checked: boolean) => void;
	onUp: () => void;
}

/** Stuck below the 44px tab strip. Borders do not stick: cells draw the line. */
const STICKY_HEADER = "sticky top-[44px] z-20 bg-card [&_tr]:border-0";
const HEADER_LINE =
	"shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--border)_50%,transparent)]";
const CELL = "py-2 sm:py-1.5";
const INTERACTIVE = "button, a, input, [role=checkbox], [role=menuitem]";

function SortHeader({
	label,
	sortKey,
	sort,
	onSort,
	className,
}: {
	label: string;
	sortKey: SortKey;
	sort: SortState;
	onSort: (key: SortKey) => void;
	className?: string;
}) {
	const onClick = useCallback(() => onSort(sortKey), [onSort, sortKey]);
	const active = sort.key === sortKey;
	let ariaSort: "ascending" | "descending" | "none" = "none";
	if (active) {
		ariaSort = sort.direction === "asc" ? "ascending" : "descending";
	}
	return (
		<TableHead
			aria-sort={ariaSort}
			className={cn("h-8", HEADER_LINE, className)}
		>
			<button
				className={cn(
					"inline-flex items-center gap-1 hover:text-foreground",
					active && "text-foreground"
				)}
				onClick={onClick}
				type="button"
			>
				{label}
				{active && sort.direction === "asc" ? (
					<ArrowUp className="size-3" />
				) : null}
				{active && sort.direction === "desc" ? (
					<ArrowDown className="size-3" />
				) : null}
			</button>
		</TableHead>
	);
}

/** The name of a row as a text field (F2). Enter saves, Escape cancels. */
function RenameInput({
	entry,
	onCommit,
	onCancel,
}: {
	entry: FileEntry;
	onCommit: (entry: FileEntry, name: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const [value, setValue] = useState(entry.name);
	const [busy, setBusy] = useState(false);
	const settled = useRef<boolean>(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const error = validateFileName(value);

	const commit = useCallback(
		async (viaBlur: boolean) => {
			if (settled.current) {
				return;
			}
			const name = value.trim();
			if (name === entry.name || (viaBlur && error)) {
				settled.current = true;
				onCancel();
				return;
			}
			if (error) {
				return;
			}
			settled.current = true;
			setBusy(true);
			const ok = await onCommit(entry, name);
			if (ok) {
				return;
			}
			if (viaBlur) {
				onCancel();
				return;
			}
			settled.current = false;
			setBusy(false);
			inputRef.current?.focus();
		},
		[entry, error, onCancel, onCommit, value]
	);

	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			event.stopPropagation();
			if (event.key === "Enter") {
				event.preventDefault();
				if (!isImeComposing(event)) {
					commit(false);
				}
			} else if (event.key === "Escape") {
				event.preventDefault();
				settled.current = true;
				onCancel();
			}
		},
		[commit, onCancel]
	);
	const onBlur = useCallback(() => {
		commit(true);
	}, [commit]);
	// Select the name without its extension, as a desktop file manager does.
	const onFocus = useCallback((event: React.FocusEvent<HTMLInputElement>) => {
		const el = event.currentTarget;
		const dot = el.value.lastIndexOf(".");
		el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
	}, []);
	const showError = value !== "" && error !== null;
	return (
		<div className="flex min-w-0 items-center gap-2">
			<FileIcon entry={entry} />
			<div className="min-w-0 flex-1">
				<Input
					aria-invalid={showError ? true : undefined}
					aria-label={`New name for ${entry.name}`}
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					autoFocus
					className="h-7 px-2 text-[13px]"
					disabled={busy}
					onBlur={onBlur}
					onChange={onChange}
					onFocus={onFocus}
					onKeyDown={onKeyDown}
					ref={inputRef}
					spellCheck={false}
					value={value}
				/>
				{showError ? (
					<p className="mt-1 text-destructive text-xs" role="alert">
						{error}
					</p>
				) : null}
			</div>
		</div>
	);
}

interface FileRowProps {
	/** Tab lands on this row; its controls can be reached with Tab too. */
	active: boolean;
	canWrite: boolean;
	/** The keyboard cursor is on this row. */
	cursor: boolean;
	/** Cut with Ctrl + X and waiting to be pasted. */
	cut: boolean;
	/** A drag is over this folder. */
	dropTarget: boolean;
	entry: FileEntry;
	handlers: FileTableHandlers;
	renaming: boolean;
	selected: boolean;
}

const FileRow = memo(function FileRowInner({
	active,
	canWrite,
	cursor,
	cut,
	dropTarget,
	entry,
	handlers,
	renaming,
	selected,
}: FileRowProps) {
	/** Whether Shift was down on the click that toggles the checkbox. */
	const shiftClick = useRef<boolean>(false);
	const onCheckboxClick = useCallback((event: React.MouseEvent) => {
		shiftClick.current = event.shiftKey;
	}, []);
	const onCheckedChange = useCallback(
		(checked: boolean) => {
			if (shiftClick.current && checked) {
				handlers.onRange(entry.path);
			} else {
				handlers.onToggle(entry.path, checked);
			}
			shiftClick.current = false;
		},
		[entry.path, handlers]
	);
	/** Shift and Ctrl clicks select; returns whether the click was one. */
	const selectByClick = useCallback(
		(event: React.MouseEvent): boolean => {
			if (event.shiftKey) {
				handlers.onRange(entry.path);
				return true;
			}
			if (event.ctrlKey || event.metaKey) {
				handlers.onToggle(entry.path);
				return true;
			}
			return false;
		},
		[entry.path, handlers]
	);
	const onNameClick = useCallback(
		(event: React.MouseEvent) => {
			if (selectByClick(event)) {
				event.preventDefault();
				return;
			}
			handlers.onOpen(entry);
		},
		[entry, handlers, selectByClick]
	);
	const onRowClick = useCallback(
		(event: React.MouseEvent) => {
			if ((event.target as HTMLElement).closest(INTERACTIVE)) {
				return;
			}
			if (!selectByClick(event)) {
				handlers.onCursor(entry.path);
			}
		},
		[entry.path, handlers, selectByClick]
	);
	// Shift + click would also select the text between the two rows.
	const onMouseDown = useCallback((event: React.MouseEvent) => {
		if (
			event.shiftKey &&
			!(event.target as HTMLElement).closest("input, textarea")
		) {
			event.preventDefault();
		}
	}, []);
	const onFocus = useCallback(
		(event: React.FocusEvent) => {
			if (event.target === event.currentTarget && !cursor) {
				handlers.onCursor(entry.path);
			}
		},
		[cursor, entry.path, handlers]
	);
	const onContextMenu = useCallback(
		() => handlers.onContext(entry),
		[entry, handlers]
	);
	const onDoubleClick = useCallback(
		(event: React.MouseEvent) => {
			if ((event.target as HTMLElement).closest(INTERACTIVE)) {
				return;
			}
			handlers.onOpen(entry);
		},
		[entry, handlers]
	);
	const onDragStart = useCallback(
		(event: React.DragEvent) => handlers.onDragStart(entry, event),
		[entry, handlers]
	);
	const isDir = entry.type === "directory";
	const warm = useDirWarmup(isDir ? entry.path : null);
	const tabIndex = active ? 0 : -1;
	const size = isDir ? null : formatBytes(entry.size);
	return (
		<TableRow
			className={cn(
				"group outline-none focus-visible:bg-foreground/[0.05]",
				cursor &&
					"bg-foreground/[0.03] [&>td:first-child]:shadow-[inset_2px_0_0_var(--foreground)]",
				selected && "bg-foreground/[0.06]",
				cut && "opacity-50",
				dropTarget &&
					"bg-foreground/[0.08] outline outline-1 outline-foreground/50 -outline-offset-1"
			)}
			data-state={selected ? "selected" : undefined}
			draggable={canWrite && !renaming}
			onClick={onRowClick}
			onContextMenu={onContextMenu}
			onDoubleClick={onDoubleClick}
			onDragEnd={handlers.onDragEnd}
			onDragStart={onDragStart}
			onFocus={onFocus}
			onMouseDown={onMouseDown}
			tabIndex={tabIndex}
			{...{
				[DROP_PATH_ATTR]: isDir ? entry.path : undefined,
				[ROW_PATH_ATTR]: entry.path,
			}}
		>
			<TableCell className={cn("w-8", CELL)}>
				<Checkbox
					aria-label={`Select ${entry.name}`}
					checked={selected}
					onCheckedChange={onCheckedChange}
					onClick={onCheckboxClick}
					tabIndex={tabIndex}
				/>
			</TableCell>
			<TableCell className={cn("max-w-0", CELL)}>
				{renaming ? (
					<RenameInput
						entry={entry}
						onCancel={handlers.onRenameCancel}
						onCommit={handlers.onRenameCommit}
					/>
				) : (
					<button
						className="flex w-full min-w-0 items-center gap-2 text-left hover:underline"
						onClick={onNameClick}
						tabIndex={tabIndex}
						title={entry.name}
						type="button"
						{...warm}
					>
						<FileIcon entry={entry} />
						<span className="min-w-0">
							<span className="block truncate">{entry.name}</span>
							<span className="block truncate text-muted-foreground text-xs sm:hidden">
								{size ? `${size} · ` : ""}
								{formatAgo(entry.modifiedAt)}
							</span>
						</span>
					</button>
				)}
			</TableCell>
			<TableCell
				className={cn(
					"hidden w-24 text-right text-muted-foreground tabular-nums sm:table-cell",
					CELL
				)}
				title={size ? `${entry.size.toLocaleString("en")} bytes` : undefined}
			>
				{size ?? "—"}
			</TableCell>
			<TableCell
				className={cn("hidden w-40 text-muted-foreground md:table-cell", CELL)}
				title={formatDateTime(entry.modifiedAt)}
			>
				{formatAgo(entry.modifiedAt)}
			</TableCell>
			<TableCell
				className={cn(
					"hidden w-28 text-muted-foreground text-xs tabular-nums lg:table-cell",
					CELL
				)}
				title={modeToString(entry.mode)}
			>
				{entry.mode}
			</TableCell>
			<TableCell className={cn("w-10 text-right", CELL)}>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label={`Actions for ${entry.name}`}
								size="icon-xs"
								tabIndex={tabIndex}
								variant="ghost"
							/>
						}
					>
						<MoreHorizontal />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-44">
						<EntryMenuItems
							entry={entry}
							onAction={handlers.onAction}
							variant="dropdown"
						/>
					</DropdownMenuContent>
				</DropdownMenu>
			</TableCell>
		</TableRow>
	);
});

export function FileTable({
	bars,
	canWrite,
	cutPaths,
	dir,
	dropTarget,
	entries,
	handlers,
	renaming,
	selection,
	showParent,
	sort,
}: {
	/** Rows under the column names that stay in view: selection, clipboard. */
	bars?: ReactNode;
	canWrite: boolean;
	cutPaths: ReadonlySet<string>;
	dir: string;
	/** Folder a drag is over, or null. */
	dropTarget: string | null;
	entries: FileEntry[];
	handlers: FileTableHandlers;
	/** Path of the row being renamed in place. */
	renaming: string | null;
	selection: ListSelection;
	showParent: boolean;
	sort: SortState;
}) {
	const { selected, cursor } = selection;
	const allSelected =
		entries.length > 0 && entries.every((e) => selected.has(e.path));
	const someSelected =
		!allSelected && entries.some((e) => selected.has(e.path));
	const onParentContext = useCallback(
		() => handlers.onContext(null),
		[handlers]
	);
	const parent = dirname(dir);
	// Tab enters the list on the cursor row, or on the first row without one.
	const activePath =
		cursor !== null && entries.some((e) => e.path === cursor)
			? cursor
			: entries[0]?.path;
	return (
		// Not the kit's <Table>: its scroll wrapper would stop the header from
		// sticking to the page. Hidden columns keep the table inside a phone.
		<table className="w-full caption-bottom text-[13px] [&_tr]:border-border/50">
			<TableHeader className={STICKY_HEADER}>
				<TableRow className="border-0 hover:bg-transparent">
					<TableHead className={cn("h-8 w-8", HEADER_LINE)}>
						<Checkbox
							aria-label="Select all"
							checked={allSelected}
							disabled={entries.length === 0}
							indeterminate={someSelected}
							onCheckedChange={handlers.onToggleAll}
						/>
					</TableHead>
					<SortHeader
						label="Name"
						onSort={handlers.onSort}
						sort={sort}
						sortKey="name"
					/>
					<SortHeader
						className="hidden text-right sm:table-cell"
						label="Size"
						onSort={handlers.onSort}
						sort={sort}
						sortKey="size"
					/>
					<SortHeader
						className="hidden md:table-cell"
						label="Modified"
						onSort={handlers.onSort}
						sort={sort}
						sortKey="modifiedAt"
					/>
					<TableHead className={cn("hidden h-8 lg:table-cell", HEADER_LINE)}>
						Mode
					</TableHead>
					<TableHead className={cn("h-8 w-10", HEADER_LINE)}>
						<span className="sr-only">Actions</span>
					</TableHead>
				</TableRow>
				{bars}
			</TableHeader>
			<TableBody>
				{showParent ? (
					<TableRow
						className={cn(
							dropTarget === parent &&
								"bg-foreground/[0.08] outline outline-1 outline-foreground/50 -outline-offset-1"
						)}
						onContextMenu={onParentContext}
						onDoubleClick={handlers.onUp}
						{...{ [DROP_PATH_ATTR]: parent }}
					>
						<TableCell className={CELL} />
						<TableCell className={CELL} colSpan={5}>
							<button
								className="flex items-center gap-2 text-muted-foreground hover:text-foreground"
								onClick={handlers.onUp}
								tabIndex={-1}
								title="Up one folder"
								type="button"
							>
								<CornerLeftUp className="size-4" />
								..
							</button>
						</TableCell>
					</TableRow>
				) : null}
				{entries.map((entry) => (
					<FileRow
						active={entry.path === activePath}
						canWrite={canWrite}
						cursor={entry.path === cursor}
						cut={cutPaths.has(entry.path)}
						dropTarget={dropTarget === entry.path}
						entry={entry}
						handlers={handlers}
						key={entry.path}
						renaming={renaming === entry.path}
						selected={selected.has(entry.path)}
					/>
				))}
			</TableBody>
		</table>
	);
}

/** A full-width row inside the sticky table header. */
export function HeaderBar({ children }: { children: ReactNode }) {
	return (
		<tr>
			<th className={cn("p-0 text-left font-normal", HEADER_LINE)} colSpan={6}>
				{children}
			</th>
		</tr>
	);
}
