"use client";

import {
	type ModSearchHit,
	type ModSort,
	ModSortSchema,
} from "@alchemy/shared/mods";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import {
	ChevronLeft,
	ChevronRight,
	Download,
	Heart,
	Layers,
	Loader2,
	Package,
	Search,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { SkeletonOf } from "@/components/skullet";
import { errorMessage } from "@/lib/errors";
import { formatCount, projectPageUrl } from "@/lib/panel/mods";
import { oneOf } from "@/lib/url-param";
import { useDebounced } from "@/lib/use-debounced";
import { useUrlParam } from "@/lib/use-url-param";

import { SAMPLE_SEARCH_HITS } from "./skeleton-samples";

const noop = () => undefined;

/**
 * The parts of a Modrinth style search card that mods, plugins and
 * datapacks share: search box and sort, paging, the result card and the
 * loading, error and empty states. Each search keeps its own query and
 * install rules.
 */

export const SEARCH_PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
/** Categories shown on a result card. */
export const MAX_RESULT_CATEGORIES = 3;

export const SORT_LABELS: Record<ModSort, string> = {
	downloads: "Most downloaded",
	follows: "Most followed",
	newest: "Newest",
	relevance: "Relevance",
	updated: "Recently updated",
};
const SORTS = Object.keys(SORT_LABELS) as ModSort[];

function sortLabel(value: ModSort): string {
	return SORT_LABELS[value] ?? value;
}

const readSort = oneOf<ModSort>(ModSortSchema.options, "relevance");

/**
 * Search text and sort of a search card. The sort lives in the address under
 * `sortParam`, so Back and a reload keep it.
 */
export function useSearchInput(sortParam = "sort") {
	const [text, setText] = useState("");
	const [sort, setSort] = useUrlParam<ModSort>(
		sortParam,
		readSort,
		"relevance"
	);
	const query = useDebounced(text.trim(), SEARCH_DEBOUNCE_MS);

	const onText = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
		[]
	);
	const onSort = useCallback(
		(value: ModSort | null) => {
			if (value) {
				setSort(value);
			}
		},
		[setSort]
	);
	return { onSort, onText, query, sort, text };
}

/** The page of a list of results. A new query or sort starts at page 1. */
export function useSearchPage(
	query: string,
	sort = "",
	size = SEARCH_PAGE_SIZE
) {
	const [offset, setOffset] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query or sort starts at page 1.
	useEffect(() => {
		setOffset(0);
	}, [query, sort]);

	const prev = useCallback(
		() => setOffset((current) => Math.max(0, current - size)),
		[size]
	);
	const next = useCallback(
		() => setOffset((current) => current + size),
		[size]
	);
	return { next, offset, prev };
}

export function ProjectIcon({ hit }: { hit: ModSearchHit }) {
	if (hit.iconUrl) {
		return (
			// biome-ignore lint/performance/noImgElement: Modrinth CDN icons aren't a configured next/image host.
			<img
				alt=""
				className="size-10 shrink-0 rounded-md object-cover"
				height={48}
				loading="lazy"
				src={hit.iconUrl}
				width={48}
			/>
		);
	}
	return (
		<span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-background text-muted-foreground">
			<Package className="size-5" />
		</span>
	);
}

/** One search result: project, counts, install and versions buttons. */
export function SearchResultCard({
	categories,
	hit,
	installed,
	installing,
	onInstall,
	onVersions,
}: {
	/** Categories to show (loaders already left out). */
	categories: string[];
	hit: ModSearchHit;
	installed: boolean;
	installing: boolean;
	onInstall: (hit: ModSearchHit) => void;
	onVersions: (hit: ModSearchHit) => void;
}) {
	const install = useCallback(() => onInstall(hit), [hit, onInstall]);
	const versions = useCallback(() => onVersions(hit), [hit, onVersions]);
	const shown = categories.slice(0, MAX_RESULT_CATEGORIES);
	return (
		<li className="flex flex-col gap-3 rounded-xl bg-card p-4">
			<div className="flex gap-3">
				<ProjectIcon hit={hit} />
				<div className="min-w-0 flex-1">
					<p className="flex items-center gap-2 truncate font-medium text-sm">
						<a
							className="truncate hover:underline"
							href={projectPageUrl(hit)}
							rel="noopener noreferrer"
							target="_blank"
						>
							{hit.title}
						</a>
						{installed ? <Badge variant="secondary">Installed</Badge> : null}
					</p>
					<p className="truncate text-muted-foreground text-xs">
						by {hit.author}
					</p>
					<p className="mt-1 line-clamp-2 text-muted-foreground text-xs">
						{hit.description}
					</p>
				</div>
			</div>
			<div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs tabular-nums">
				<span className="inline-flex items-center gap-1">
					<Download className="size-3" />
					{formatCount(hit.downloads)}
				</span>
				{hit.follows > 0 ? (
					<span className="inline-flex items-center gap-1">
						<Heart className="size-3" />
						{formatCount(hit.follows)}
					</span>
				) : null}
				{shown.length > 0 ? (
					<span className="capitalize">{shown.join(" · ")}</span>
				) : null}
			</div>
			<div className="flex gap-1.5">
				<Button
					className="flex-1"
					disabled={installing}
					onClick={install}
					size="sm"
					variant={installed ? "outline" : "default"}
				>
					{installing ? <Loader2 className="animate-spin" /> : <Download />}
					{installed ? "Reinstall latest" : "Install"}
				</Button>
				<Button onClick={versions} size="sm" variant="outline">
					<Layers /> Versions
				</Button>
			</div>
		</li>
	);
}

/** Search box and sort menu. */
export function SearchToolbar({
	label,
	onSort,
	onText,
	sort,
	sortDisabled = false,
	text,
}: {
	/** What is searched, for example "mods" or "datapacks". */
	label: string;
	onSort: (value: ModSort | null) => void;
	onText: (event: React.ChangeEvent<HTMLInputElement>) => void;
	sort: ModSort;
	sortDisabled?: boolean;
	text: string;
}) {
	return (
		<div className="flex flex-col gap-2 sm:flex-row">
			<div className="relative flex-1">
				<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
				<Input
					aria-label={`Search ${label}`}
					className="pl-8"
					maxLength={100}
					onChange={onText}
					placeholder={`Search ${label}…`}
					type="search"
					value={text}
				/>
			</div>
			<Select disabled={sortDisabled} onValueChange={onSort} value={sort}>
				<SelectTrigger aria-label="Sort by" className="w-full sm:w-48">
					<SelectValue>{sortLabel}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{SORTS.map((item) => (
						<SelectItem key={item} value={item}>
							{SORT_LABELS[item]}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

/** Loading, error, empty or the result cards of one search page. */
export function SearchResults({
	children,
	empty,
	error,
	hitCount,
	isError,
	isPending,
}: {
	/** The result cards. */
	children: React.ReactNode;
	/** Text when nothing matches. */
	empty: string;
	error: unknown;
	hitCount: number;
	isError: boolean;
	isPending: boolean;
}) {
	if (isPending) {
		// The cards come from the caller, so the skeleton draws sample cards.
		return (
			<SkeletonOf
				data={null}
				id="panel-mod-search-results"
				label="Loading results"
				sample={SAMPLE_SEARCH_HITS}
			>
				{(hits) => (
					<ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
						{hits.map((hit) => (
							<SearchResultCard
								categories={hit.categories}
								hit={hit}
								installed={false}
								installing={false}
								key={hit.projectId}
								onInstall={noop}
								onVersions={noop}
							/>
						))}
					</ul>
				)}
			</SkeletonOf>
		);
	}
	if (isError) {
		return (
			<p className="text-muted-foreground text-sm">
				Search failed: {errorMessage(error)}
			</p>
		);
	}
	if (hitCount === 0) {
		return (
			<p className="py-8 text-center text-muted-foreground text-sm">{empty}</p>
		);
	}
	return <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">{children}</ul>;
}

/** "N results, page x of y" with previous and next, when there is more than one page. */
export function SearchPager({
	fetching,
	offset,
	onNext,
	onPrev,
	total,
}: {
	fetching: boolean;
	offset: number;
	onNext: () => void;
	onPrev: () => void;
	total: number;
}) {
	if (total <= SEARCH_PAGE_SIZE) {
		return null;
	}
	const page = Math.floor(offset / SEARCH_PAGE_SIZE) + 1;
	const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
	return (
		<div className="flex items-center justify-between text-muted-foreground text-xs">
			<span>
				{formatCount(total)} results · page {page} of {pages}
			</span>
			<div className="flex gap-1">
				<Button
					aria-label="Previous page"
					disabled={offset === 0 || fetching}
					onClick={onPrev}
					size="icon-sm"
					variant="outline"
				>
					<ChevronLeft />
				</Button>
				<Button
					aria-label="Next page"
					disabled={page >= pages || fetching}
					onClick={onNext}
					size="icon-sm"
					variant="outline"
				>
					<ChevronRight />
				</Button>
			</div>
		</div>
	);
}
