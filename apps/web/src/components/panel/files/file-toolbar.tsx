"use client";

import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
	BreadcrumbPage,
	BreadcrumbSeparator,
} from "@alchemy/ui/components/breadcrumb";
import { Button } from "@alchemy/ui/components/button";
import {
	ContextMenuItem,
	ContextMenuSeparator,
} from "@alchemy/ui/components/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Input } from "@alchemy/ui/components/input";
import { cn } from "@alchemy/ui/lib/utils";
import {
	ChevronDown,
	ClipboardPaste,
	FilePlus,
	FolderPlus,
	FolderUp,
	HardDrive,
	Link as LinkIcon,
	ListChecks,
	Plus,
	RefreshCw,
	TextCursorInput,
	Upload,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Keys } from "@/components/keys";
import { isImeComposing } from "@/lib/ime";
import type { QuickFile } from "@/lib/panel/files-ops";
import { basename, dirname, filesHref, pathSegments } from "@/lib/panel/paths";
import { DirLink } from "./dir-navigation";
import { DROP_PATH_ATTR } from "./file-table";

const DROP_HIGHLIGHT =
	"rounded-[5px] bg-foreground/[0.08] text-foreground outline outline-1 outline-foreground/50";

/** The path as a text field: type or paste a path, Enter goes there. */
function PathInput({
	dir,
	onCancel,
	onGo,
}: {
	dir: string;
	onCancel: () => void;
	onGo: (text: string) => void;
}) {
	const [value, setValue] = useState(`/${dir}`);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Enter") {
				event.preventDefault();
				if (!isImeComposing(event)) {
					onGo(value);
				}
			} else if (event.key === "Escape") {
				event.preventDefault();
				onCancel();
			}
		},
		[onCancel, onGo, value]
	);
	const onFocus = useCallback(
		(event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
		[]
	);
	return (
		<Input
			aria-label="Go to a path"
			autoCapitalize="off"
			autoComplete="off"
			autoCorrect="off"
			autoFocus
			className="h-8 min-w-0 flex-1 text-[13px] md:max-w-md"
			onBlur={onCancel}
			onChange={onChange}
			onFocus={onFocus}
			onKeyDown={onKeyDown}
			placeholder="/plugins/Essentials/config.yml"
			spellCheck={false}
			value={value}
		/>
	);
}

/**
 * Where you are: a breadcrumb whose folders also take dropped rows, and a
 * path box (Ctrl + Shift + G) to jump straight to a folder or a file.
 */
export function PathBar({
	base,
	dir,
	dropTarget,
	editing,
	onEditingChange,
	onGo,
}: {
	base: string;
	dir: string;
	/** Folder a dragged row is over, or null. */
	dropTarget: string | null;
	editing: boolean;
	onEditingChange: (editing: boolean) => void;
	onGo: (text: string) => void;
}) {
	const segments = pathSegments(dir);
	const startEditing = useCallback(
		() => onEditingChange(true),
		[onEditingChange]
	);
	const stopEditing = useCallback(
		() => onEditingChange(false),
		[onEditingChange]
	);
	// Give the focus back to the button the path box replaced.
	const buttonRef = useRef<HTMLButtonElement>(null);
	const wasEditing = useRef<boolean>(false);
	useEffect(() => {
		if (wasEditing.current && !editing) {
			buttonRef.current?.focus();
		}
		wasEditing.current = editing;
	}, [editing]);
	if (editing) {
		return <PathInput dir={dir} onCancel={stopEditing} onGo={onGo} />;
	}
	return (
		<div className="flex min-w-0 items-center gap-1">
			<Breadcrumb className="min-w-0">
				<BreadcrumbList className="flex-nowrap overflow-x-auto">
					<BreadcrumbItem>
						{segments.length === 0 ? (
							<BreadcrumbPage className="inline-flex items-center gap-1">
								<HardDrive className="size-3.5" /> data
							</BreadcrumbPage>
						) : (
							<BreadcrumbLink
								className={cn(
									"inline-flex items-center gap-1",
									dropTarget === "" && DROP_HIGHLIGHT
								)}
								render={<DirLink base={base} path="" />}
								{...{ [DROP_PATH_ATTR]: "" }}
							>
								<HardDrive className="size-3.5" /> data
							</BreadcrumbLink>
						)}
					</BreadcrumbItem>
					{segments.map((segment, index) => (
						<BreadcrumbItem className="shrink-0" key={segment.path}>
							<BreadcrumbSeparator />
							{index === segments.length - 1 ? (
								<BreadcrumbPage className="max-w-48 truncate">
									{segment.name}
								</BreadcrumbPage>
							) : (
								<BreadcrumbLink
									className={cn(
										"max-w-32 truncate",
										dropTarget === segment.path && DROP_HIGHLIGHT
									)}
									render={<DirLink base={base} path={segment.path} />}
									{...{ [DROP_PATH_ATTR]: segment.path }}
								>
									{segment.name}
								</BreadcrumbLink>
							)}
						</BreadcrumbItem>
					))}
				</BreadcrumbList>
			</Breadcrumb>
			<Button
				aria-keyshortcuts="Control+Shift+G"
				aria-label="Go to a path"
				className="shrink-0 text-muted-foreground"
				onClick={startEditing}
				ref={buttonRef}
				size="icon-xs"
				title="Go to a path (Ctrl Shift G)"
				variant="ghost"
			>
				<TextCursorInput />
			</Button>
		</div>
	);
}

/** One click to the files that matter for the game and the last ones opened. */
export function QuickAccess({
	base,
	quick,
	recent,
}: {
	base: string;
	quick: readonly QuickFile[];
	recent: readonly string[];
}) {
	if (quick.length === 0 && recent.length === 0) {
		return null;
	}
	const link = "shrink-0 text-muted-foreground hover:text-foreground";
	const href = (path: string) =>
		filesHref(base, { edit: path, path: dirname(path) }) as Route;
	return (
		<nav
			aria-label="Quick access"
			className="flex items-center gap-x-3 overflow-x-auto whitespace-nowrap text-xs"
		>
			{quick.length > 0 ? (
				<>
					<span className="shrink-0 font-medium">Quick access</span>
					{quick.map((file) => (
						<Link
							className={link}
							href={href(file.path)}
							key={file.path}
							title={`/${file.path}`}
						>
							{file.label}
						</Link>
					))}
				</>
			) : null}
			{recent.length > 0 ? (
				<>
					<span
						className={cn("shrink-0 font-medium", quick.length > 0 && "pl-3")}
					>
						Recent
					</span>
					{recent.map((path) => (
						<Link
							className={link}
							href={href(path)}
							key={path}
							title={`/${path}`}
						>
							{basename(path)}
						</Link>
					))}
				</>
			) : null}
		</nav>
	);
}

export interface WriteMenuHandlers {
	onNewFile: () => void;
	onNewFolder: () => void;
	onPickFiles: () => void;
	onPickFolder: () => void;
	onPull: () => void;
}

/** "New" and "Upload" toolbar menus (files.write only). */
export function WriteMenus({
	onNewFile,
	onNewFolder,
	onPull,
	onPickFiles,
	onPickFolder,
}: WriteMenuHandlers) {
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={<Button aria-label="New" size="sm" variant="outline" />}
				>
					<Plus />
					<span className="hidden sm:inline">New</span>
					<ChevronDown className="hidden sm:block" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-44">
					<DropdownMenuItem onClick={onNewFile}>
						<FilePlus /> New file
					</DropdownMenuItem>
					<DropdownMenuItem onClick={onNewFolder}>
						<FolderPlus /> New folder
					</DropdownMenuItem>
					<DropdownMenuItem onClick={onPull}>
						<LinkIcon /> Pull from URL
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<DropdownMenu>
				<DropdownMenuTrigger render={<Button aria-label="Upload" size="sm" />}>
					<Upload />
					<span className="hidden sm:inline">Upload</span>
					<ChevronDown className="hidden sm:block" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-44">
					<DropdownMenuItem onClick={onPickFiles}>
						<Upload /> Files
					</DropdownMenuItem>
					<DropdownMenuItem onClick={onPickFolder}>
						<FolderUp /> Folder
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</>
	);
}

/** Context menu items for the empty area of the file table. */
export function BackgroundMenuItems({
	canWrite,
	onPaste,
	onRefresh,
	onSelectAll,
	...menus
}: WriteMenuHandlers & {
	canWrite: boolean;
	/** Set when files are cut or copied and can be pasted here. */
	onPaste: (() => void) | null;
	onRefresh: () => void;
	onSelectAll: () => void;
}) {
	return (
		<>
			{canWrite ? (
				<>
					{onPaste ? (
						<>
							<ContextMenuItem onClick={onPaste}>
								<ClipboardPaste /> Paste
								<Keys className="ml-auto" keys={["Ctrl", "V"]} />
							</ContextMenuItem>
							<ContextMenuSeparator />
						</>
					) : null}
					<ContextMenuItem onClick={menus.onNewFile}>
						<FilePlus /> New file
					</ContextMenuItem>
					<ContextMenuItem onClick={menus.onNewFolder}>
						<FolderPlus /> New folder
					</ContextMenuItem>
					<ContextMenuItem onClick={menus.onPull}>
						<LinkIcon /> Pull from URL
					</ContextMenuItem>
					<ContextMenuSeparator />
					<ContextMenuItem onClick={menus.onPickFiles}>
						<Upload /> Upload files
					</ContextMenuItem>
					<ContextMenuItem onClick={menus.onPickFolder}>
						<FolderUp /> Upload folder
					</ContextMenuItem>
					<ContextMenuSeparator />
				</>
			) : null}
			<ContextMenuItem onClick={onSelectAll}>
				<ListChecks /> Select all
				<Keys className="ml-auto" keys={["Ctrl", "A"]} />
			</ContextMenuItem>
			<ContextMenuItem onClick={onRefresh}>
				<RefreshCw /> Refresh
			</ContextMenuItem>
		</>
	);
}
