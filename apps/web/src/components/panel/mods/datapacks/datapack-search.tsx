"use client";

import {
	DATAPACK_LOADER,
	type DatapackTarget,
} from "@alchemy/shared/datapacks";
import type { ModSearchHit, ModSort } from "@alchemy/shared/mods";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
	ChevronLeft,
	ChevronRight,
	Download,
	Layers,
	Loader2,
	Search,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { errorMessage } from "@/lib/errors";
import { datapackKeys } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";
import { formatCount, projectPageUrl } from "@/lib/panel/mods";

import { usePanel } from "../../panel-context";
import { ProjectIcon, SORT_LABELS, useDebounced } from "../mod-search";

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;
const SEARCH_STALE_MS = 60_000;
const SORTS = Object.keys(SORT_LABELS) as ModSort[];
const MAX_CATEGORIES = 3;

function sortLabel(value: ModSort): string {
	return SORT_LABELS[value] ?? value;
}

function ResultRow({
	hit,
	installed,
	installing,
	onInstall,
	onVersions,
}: {
	hit: ModSearchHit;
	installed: boolean;
	installing: boolean;
	onInstall: (hit: ModSearchHit) => void;
	onVersions: (hit: ModSearchHit) => void;
}) {
	const install = useCallback(() => onInstall(hit), [hit, onInstall]);
	const versions = useCallback(() => onVersions(hit), [hit, onVersions]);
	const categories = hit.categories
		.filter((category) => category !== DATAPACK_LOADER)
		.slice(0, MAX_CATEGORIES);
	return (
		<li className="flex flex-col gap-3 border-t pt-4">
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
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs tabular-nums">
				<span className="inline-flex items-center gap-1">
					<Download className="size-3" />
					{formatCount(hit.downloads)}
				</span>
				{categories.length > 0 ? (
					<span className="capitalize">{categories.join(" · ")}</span>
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
					{installed ? "Install latest" : "Install"}
				</Button>
				<Button onClick={versions} size="sm" variant="outline">
					<Layers /> Versions
				</Button>
			</div>
		</li>
	);
}

/** Modrinth datapacks for the server's Minecraft version. */
export function DatapackSearch({
	target,
	installedProjectIds,
	installingProjectId,
	onInstall,
	onVersions,
}: {
	target: DatapackTarget;
	installedProjectIds: ReadonlySet<string>;
	installingProjectId: string | null;
	onInstall: (hit: ModSearchHit) => void;
	onVersions: (hit: ModSearchHit) => void;
}) {
	const { server } = usePanel();
	const [text, setText] = useState("");
	const [sort, setSort] = useState<ModSort>("relevance");
	const [offset, setOffset] = useState(0);
	const query = useDebounced(text.trim(), DEBOUNCE_MS);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query or sort starts at page 1.
	useEffect(() => {
		setOffset(0);
	}, [query, sort]);

	const search = useQuery({
		placeholderData: keepPreviousData,
		queryFn: () =>
			datapacksApi.search(server.id, {
				limit: PAGE_SIZE,
				offset,
				query,
				sort,
			}),
		queryKey: datapackKeys.search(server.id, { offset, query, sort }),
		staleTime: SEARCH_STALE_MS,
	});

	const onText = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
		[]
	);
	const onSort = useCallback((value: ModSort | null) => {
		if (value) {
			setSort(value);
		}
	}, []);
	const prev = useCallback(
		() => setOffset((current) => Math.max(0, current - PAGE_SIZE)),
		[]
	);
	const next = useCallback(
		() => setOffset((current) => current + PAGE_SIZE),
		[]
	);

	const { data } = search;
	const total = data?.totalHits ?? 0;
	const page = Math.floor(offset / PAGE_SIZE) + 1;
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

	let body: React.ReactNode;
	if (search.isPending) {
		body = (
			<div className="grid gap-3 md:grid-cols-2">
				{["a", "b", "c", "d"].map((k) => (
					<Skeleton className="h-40 rounded-md" key={k} />
				))}
			</div>
		);
	} else if (search.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Search failed: {errorMessage(search.error)}
			</p>
		);
	} else if (!data || data.hits.length === 0) {
		body = (
			<p className="py-8 text-center text-muted-foreground text-sm">
				No datapacks match{query ? ` "${query}"` : ""}.
			</p>
		);
	} else {
		body = (
			<ul className="grid gap-x-8 gap-y-5 md:grid-cols-2">
				{data.hits.map((hit) => (
					<ResultRow
						hit={hit}
						installed={installedProjectIds.has(hit.projectId)}
						installing={installingProjectId === hit.projectId}
						key={hit.projectId}
						onInstall={onInstall}
						onVersions={onVersions}
					/>
				))}
			</ul>
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>Browse datapacks</CardTitle>
				<CardDescription>
					From Modrinth
					{target.gameVersion
						? `, for Minecraft ${target.gameVersion}`
						: ", all Minecraft versions (this server's version is not a fixed release)"}
					. Datapacks install into{" "}
					<span className="font-medium">{target.directory}/</span>.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 py-4">
				<div className="flex flex-col gap-2 sm:flex-row">
					<div className="relative flex-1">
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<Input
							aria-label="Search datapacks"
							className="pl-8"
							maxLength={100}
							onChange={onText}
							placeholder="Search datapacks…"
							type="search"
							value={text}
						/>
					</div>
					<Select onValueChange={onSort} value={sort}>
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
				{body}
				{total > PAGE_SIZE ? (
					<div className="flex items-center justify-between text-muted-foreground text-xs">
						<span>
							{formatCount(total)} results · page {page} of {pages}
						</span>
						<div className="flex gap-1">
							<Button
								aria-label="Previous page"
								disabled={offset === 0 || search.isFetching}
								onClick={prev}
								size="icon-sm"
								variant="outline"
							>
								<ChevronLeft />
							</Button>
							<Button
								aria-label="Next page"
								disabled={page >= pages || search.isFetching}
								onClick={next}
								size="icon-sm"
								variant="outline"
							>
								<ChevronRight />
							</Button>
						</div>
					</div>
				) : null}
			</CardContent>
		</Card>
	);
}
