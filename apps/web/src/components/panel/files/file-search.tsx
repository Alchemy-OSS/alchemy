"use client";

import type { FsSearchResult } from "@alchemy/shared/file-search";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { useQuery } from "@tanstack/react-query";
import { FileSearch, FolderOpen, TriangleAlert, X } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";

import { SkeletonOf, useIsSample } from "@/components/skullet";
import { api } from "@/lib/api";
import { isImeComposing } from "@/lib/ime";
import {
	FILE_SEARCH_DEBOUNCE_MS,
	type FileSearchGroup,
	type FileSearchMode,
	type FileSearchRequest,
	fileSearchErrorMessage,
	fileSearchRequest,
	groupSearchMatches,
	highlightSegments,
	searchResultHref,
} from "@/lib/panel/file-search";
import { formatBytes } from "@/lib/panel/format";
import { dirname, filesHref } from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";
import { SAMPLE_CONTENT_SEARCH, SAMPLE_NAME_SEARCH } from "./skeleton-samples";

/** Results are cached briefly so going back and forth stays instant. */
const SEARCH_STALE_MS = 30_000;

export interface FileSearchState {
	caseSensitive: boolean;
	mode: FileSearchMode;
	text: string;
}

export const EMPTY_FILE_SEARCH: FileSearchState = {
	caseSensitive: false,
	mode: "name",
	text: "",
};

/** The request for `state`, with the name search debounced while typing. */
export function useFileSearchRequest(
	dir: string,
	state: FileSearchState
): FileSearchRequest | null {
	const [debounced, setDebounced] = useState(state.text);
	useEffect(() => {
		if (state.mode === "content") {
			setDebounced(state.text);
			return;
		}
		const timer = window.setTimeout(
			() => setDebounced(state.text),
			FILE_SEARCH_DEBOUNCE_MS
		);
		return () => window.clearTimeout(timer);
	}, [state.mode, state.text]);
	return fileSearchRequest(dir, debounced, state.mode, state.caseSensitive);
}

/** Toolbar search box: typing searches names, Enter searches contents. */
export function FileSearchBox({
	inputRef,
	state,
	onChange,
}: {
	/** Lets Ctrl + F put the cursor in the box. */
	inputRef?: React.Ref<HTMLInputElement>;
	state: FileSearchState;
	onChange: (state: FileSearchState) => void;
}) {
	const hintId = useId();
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ ...state, mode: "name", text: event.target.value }),
		[onChange, state]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Enter") {
				event.preventDefault();
				if (!isImeComposing(event) && state.text.trim()) {
					onChange({ ...state, mode: "content" });
				}
			} else if (event.key === "Escape" && state.text) {
				event.preventDefault();
				onChange(EMPTY_FILE_SEARCH);
			}
		},
		[onChange, state]
	);
	return (
		<div className="relative min-w-0 flex-1 md:w-64 md:flex-none">
			<FileSearch className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
			<Input
				aria-describedby={hintId}
				aria-keyshortcuts="Control+F Enter Escape"
				aria-label="Search files"
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				className="h-8 w-full pl-7"
				maxLength={200}
				onChange={onInput}
				onKeyDown={onKeyDown}
				placeholder="Search files"
				ref={inputRef}
				spellCheck={false}
				type="search"
				value={state.text}
			/>
			<span className="sr-only" id={hintId}>
				Typing searches file names in this folder and below. Press Enter to
				search inside files instead. Escape clears the search.
			</span>
		</div>
	);
}

function Highlighted({
	text,
	needle,
	caseSensitive,
}: {
	text: string;
	needle: string;
	caseSensitive: boolean;
}) {
	return (
		<>
			{highlightSegments(text, needle, caseSensitive).map((segment, index) =>
				segment.match ? (
					<mark
						className="rounded-[3px] bg-yellow-400/30 text-foreground"
						// Segments of one string never reorder.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above.
						key={index}
					>
						{segment.text}
					</mark>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: see above.
					<span key={index}>{segment.text}</span>
				)
			)}
		</>
	);
}

function ResultGroup({
	group,
	base,
	request,
}: {
	group: FileSearchGroup;
	base: string;
	request: FileSearchRequest;
}) {
	const nameNeedle = request.name ?? "";
	const contentNeedle = request.content ?? "";
	// The skeleton's sample rows must not prefetch their made-up paths.
	const prefetch = useIsSample() ? false : undefined;
	return (
		<li className="grid gap-1 py-2">
			<div className="flex min-w-0 items-center gap-2">
				<Link
					className="min-w-0 truncate text-sm hover:underline"
					href={
						searchResultHref(base, group.path, group.lines[0]?.line) as Route
					}
					prefetch={prefetch}
				>
					<Highlighted
						caseSensitive={false}
						needle={nameNeedle}
						text={group.path}
					/>
				</Link>
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
					{formatBytes(group.size)}
				</span>
				<Link
					aria-label={`Show ${group.path} in its folder`}
					className="ml-auto shrink-0 text-muted-foreground hover:text-foreground"
					href={filesHref(base, { path: dirname(group.path) }) as Route}
					prefetch={prefetch}
					title="Show in folder"
				>
					<FolderOpen className="size-3.5" />
				</Link>
			</div>
			{group.lines.length > 0 ? (
				<ul className="grid gap-0.5">
					{group.lines.map((item) => (
						<li key={item.line}>
							<Link
								className="flex gap-3 rounded-md px-2 py-1 font-mono text-xs hover:bg-foreground/[0.05]"
								href={searchResultHref(base, group.path, item.line) as Route}
								prefetch={prefetch}
							>
								{/* Name = "<path>, line <N> <preview>": the preview tells matches apart. */}
								<span className="sr-only">{`${group.path}, line `}</span>
								<span className="w-10 shrink-0 text-right text-muted-foreground tabular-nums">
									{item.line}
								</span>
								<span className="min-w-0 whitespace-pre-wrap break-all">
									<Highlighted
										caseSensitive={request.caseSensitive}
										needle={contentNeedle}
										text={item.preview}
									/>
								</span>
							</Link>
						</li>
					))}
				</ul>
			) : null}
		</li>
	);
}

function SearchResultList({
	base,
	request,
	result,
}: {
	base: string;
	request: FileSearchRequest;
	result: FsSearchResult;
}) {
	const groups = groupSearchMatches(result.matches);
	return (
		<>
			{groups.length === 0 ? (
				<p className="px-3 py-6 text-center text-muted-foreground text-sm">
					No matches.
				</p>
			) : (
				<ul className="px-3">
					{groups.map((group) => (
						<ResultGroup
							base={base}
							group={group}
							key={group.path}
							request={request}
						/>
					))}
				</ul>
			)}
			{result.truncated ? (
				<p className="px-3 py-2 text-muted-foreground text-xs">
					Results truncated after scanning {result.scanned} entries. Search a
					smaller folder or use a more specific term.
				</p>
			) : null}
		</>
	);
}

/** Results of a name or content search (replaces the listing while active). */
export function FileSearchResults({
	serverId,
	base,
	dir,
	state,
	onChange,
}: {
	serverId: string;
	base: string;
	dir: string;
	state: FileSearchState;
	onChange: (state: FileSearchState) => void;
}) {
	const request = useFileSearchRequest(dir, state);
	const query = useQuery({
		enabled: request !== null,
		queryFn: ({ signal }) =>
			api.files.search(serverId, request ?? { root: "/" }, signal),
		queryKey: panelKeys.fileSearch(
			serverId,
			request ?? { caseSensitive: false, root: "/" }
		),
		retry: false,
		staleTime: SEARCH_STALE_MS,
	});
	const clear = useCallback(() => onChange(EMPTY_FILE_SEARCH), [onChange]);
	const toggleCase = useCallback(
		() => onChange({ ...state, caseSensitive: !state.caseSensitive }),
		[onChange, state]
	);
	const searchContents = useCallback(
		() => onChange({ ...state, mode: "content" }),
		[onChange, state]
	);
	const where = dir ? `/${dir}` : "all files";
	const what =
		state.mode === "content"
			? `Files containing “${state.text.trim()}”`
			: `Files named “${state.text.trim()}”`;

	let body: React.ReactNode;
	if (request === null) {
		body = (
			<p className="px-3 py-6 text-center text-muted-foreground text-sm">
				Keep typing to search file names, or press Enter to search inside files.
			</p>
		);
	} else if (query.isError) {
		body = (
			<p
				className="flex items-center justify-center gap-2 px-3 py-6 text-center text-muted-foreground text-sm"
				role="alert"
			>
				<TriangleAlert className="size-4" />
				{fileSearchErrorMessage(query.error)}
			</p>
		);
	} else {
		body = (
			<SkeletonOf
				className="[--skullet-base:var(--background)]"
				data={query.data}
				id="panel-file-search"
				label="Searching files"
				sample={request.content ? SAMPLE_CONTENT_SEARCH : SAMPLE_NAME_SEARCH}
			>
				{(result) => (
					<SearchResultList base={base} request={request} result={result} />
				)}
			</SkeletonOf>
		);
	}

	return (
		<section
			aria-label="File search results"
			className="overflow-hidden rounded-xl bg-card"
		>
			<div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
				<p
					aria-live="polite"
					className="min-w-0 truncate text-xs"
					role="status"
				>
					<span className="font-medium">{what}</span>{" "}
					<span className="text-muted-foreground">in {where}</span>
					{query.data && request
						? ` · ${query.data.matches.length} match${query.data.matches.length === 1 ? "" : "es"}`
						: ""}
				</p>
				<div className="ml-auto flex items-center gap-1">
					{state.mode === "name" ? (
						<Button
							disabled={!state.text.trim()}
							onClick={searchContents}
							size="xs"
							variant="ghost"
						>
							Search contents
						</Button>
					) : (
						<Button
							aria-pressed={state.caseSensitive}
							onClick={toggleCase}
							size="xs"
							variant={state.caseSensitive ? "secondary" : "ghost"}
						>
							Match case
						</Button>
					)}
					<Button
						aria-label="Clear search"
						onClick={clear}
						size="icon-xs"
						variant="ghost"
					>
						<X />
					</Button>
				</div>
			</div>
			{body}
		</section>
	);
}
