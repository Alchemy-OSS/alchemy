"use client";

import {
	type ModpackHit,
	type ModpackSource,
	ModpackSourceSchema,
} from "@alchemy/shared/modpacks";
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
	Tabs,
	TabsContent,
	TabsList,
	TabsPanels,
	TabsTrigger,
} from "@alchemy/ui/components/tabs";
import { onPhone } from "@alchemy/ui/lib/touch";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronLeft,
	ChevronRight,
	Download,
	Package,
	PackageOpen,
	Search,
} from "lucide-react";
import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	currentModpack,
	MODPACK_SOURCE_LABELS,
	modpackSources,
} from "@/lib/panel/modpacks";
import { formatCount } from "@/lib/panel/mods";
import { panelKeys } from "@/lib/panel/queries";
import { oneOf } from "@/lib/url-param";
import { useFeatures } from "@/lib/use-billing";
import { useDebounced } from "@/lib/use-debounced";
import { useUrlParam } from "@/lib/use-url-param";

import { usePanel } from "../panel-context";
import { ModpackInstallDialog } from "./modpack-install-dialog";
import { useSearchPage } from "./modrinth-browse";
import { SAMPLE_MODPACK_HITS } from "./skeleton-samples";

const PAGE_SIZE = 12;
const DEBOUNCE_MS = 300;

/** The source tab lives in the address (`?pack-source=ftb`) for Back and reload. */
const readSource = oneOf<ModpackSource>(
	ModpackSourceSchema.options,
	"modrinth"
);

function PackIcon({ hit }: { hit: ModpackHit }) {
	if (hit.iconUrl) {
		return (
			// biome-ignore lint/performance/noImgElement: pack icons come from several CDNs that aren't next/image hosts.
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

function PackCard({
	hit,
	current,
	onInstall,
}: {
	hit: ModpackHit;
	current: boolean;
	onInstall: (hit: ModpackHit) => void;
}) {
	const install = useCallback(() => onInstall(hit), [hit, onInstall]);
	return (
		<li className="flex flex-col gap-3 rounded-xl bg-card p-4">
			<div className="flex gap-3">
				<PackIcon hit={hit} />
				<div className="min-w-0 flex-1">
					<p className="flex items-center gap-2 truncate font-medium text-sm">
						<a
							className="truncate hover:underline"
							href={hit.pageUrl}
							rel="noopener noreferrer"
							target="_blank"
						>
							{hit.title}
						</a>
						{current ? <Badge variant="secondary">Installed</Badge> : null}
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
				{hit.gameVersions[0] ? <span>{hit.gameVersions[0]}</span> : null}
				{hit.loaders.length > 0 ? (
					<span className="capitalize">
						{hit.loaders.slice(0, 2).join(" · ")}
					</span>
				) : null}
				{hit.minMemoryMb ? (
					<span>min {Math.round(hit.minMemoryMb / 1024)} GB</span>
				) : null}
			</div>
			<Button
				onClick={install}
				size="sm"
				variant={current ? "outline" : "default"}
			>
				<PackageOpen /> {current ? "Reinstall" : "Install"}
			</Button>
		</li>
	);
}

/** One page of packs of one source. */
function searchOptions(
	serverId: string,
	search: { offset: number; query: string; source: ModpackSource }
) {
	return queryOptions({
		queryFn: () =>
			api.modpacks.search(serverId, { ...search, limit: PAGE_SIZE }),
		queryKey: panelKeys.modpackSearch(serverId, search),
		retry: (count, error) => !isMissing(error) && count < 2,
		staleTime: 5 * 60_000,
	});
}

/** Older APIs have no modpack search. */
function isMissing(error: unknown): boolean {
	return error instanceof ApiRequestError && error.status === 404;
}

type Results = Awaited<ReturnType<typeof api.modpacks.search>>;

/** What one source found, page by page. */
function SourcePacks({
	last,
	onInstall,
	query,
	source,
}: {
	/** The results shown last, of any source. */
	last: RefObject<Results | undefined>;
	onInstall: (hit: ModpackHit) => void;
	query: string;
	source: ModpackSource;
}) {
	const { server, game } = usePanel();
	const current = currentModpack(game, server.variables);
	const { next, offset, prev } = useSearchPage(query, "", PAGE_SIZE);
	const { data, error, isError, isFetching } = useQuery({
		...searchOptions(server.id, { offset, query, source }),
		// A wide screen keeps the old results until the new ones are there. On a
		// phone this pane can slide in next to another source, so it waits.
		placeholderData: (previous: Results | undefined) =>
			previous ?? (last.current && !onPhone() ? last.current : undefined),
	});
	useEffect(() => {
		last.current = data;
	}, [data, last]);
	const total = data?.totalHits ?? 0;
	const page = Math.floor(offset / PAGE_SIZE) + 1;
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

	return (
		<>
			{isError ? (
				<p className="text-muted-foreground text-sm">
					Search failed: {errorMessage(error)}
				</p>
			) : (
				<SkeletonOf
					data={data?.hits}
					id="panel-modpacks"
					label="Loading modpacks"
					sample={SAMPLE_MODPACK_HITS}
				>
					{(hits) =>
						hits.length === 0 ? (
							<p className="py-8 text-center text-muted-foreground text-sm">
								No modpacks match{query ? ` "${query}"` : ""}.
							</p>
						) : (
							<ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
								{hits.map((hit) => (
									<PackCard
										current={
											current?.source === hit.source &&
											(current.packId === hit.packId ||
												current.packId === hit.slug)
										}
										hit={hit}
										key={`${hit.source}:${hit.packId}`}
										onInstall={onInstall}
									/>
								))}
							</ul>
						)
					}
				</SkeletonOf>
			)}
			{total > PAGE_SIZE ? (
				<div className="flex items-center justify-between text-muted-foreground text-xs">
					<span>
						{formatCount(total)} packs · page {page} of {pages}
					</span>
					<div className="flex gap-1">
						<Button
							aria-label="Previous page"
							disabled={offset === 0 || isFetching}
							onClick={prev}
							size="icon-sm"
							variant="outline"
						>
							<ChevronLeft />
						</Button>
						<Button
							aria-label="Next page"
							disabled={page >= pages || isFetching}
							onClick={next}
							size="icon-sm"
							variant="outline"
						>
							<ChevronRight />
						</Button>
					</div>
				</div>
			) : null}
		</>
	);
}

/** One-click modpacks (v4 F6): Modrinth, FTB and CurseForge (when configured). */
export function ModpacksSection() {
	const { server, game, can } = usePanel();
	const features = useFeatures();
	const sources = modpackSources(features);
	const [picked, setSource] = useUrlParam(
		"pack-source",
		readSource,
		"modrinth"
	);
	const source = sources.includes(picked) ? picked : "modrinth";
	const [text, setText] = useState("");
	const [installing, setInstalling] = useState<ModpackHit | null>(null);
	const query = useDebounced(text.trim(), DEBOUNCE_MS);
	const current = currentModpack(game, server.variables);
	const last = useRef<Results>(undefined);
	const queryClient = useQueryClient();
	// The same request as the open pane's first page, so it is sent once.
	const first = useQuery(
		searchOptions(server.id, { offset: 0, query, source })
	);

	const onSource = useCallback(
		(value: string) => setSource(readSource(value)),
		[setSource]
	);
	const onLand = useCallback(
		(neighbours: string[]) => {
			for (const each of neighbours.map(readSource)) {
				queryClient.prefetchQuery(
					searchOptions(server.id, { offset: 0, query, source: each })
				);
			}
		},
		[query, queryClient, server.id]
	);
	const onText = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
		[]
	);
	const closeInstall = useCallback(() => setInstalling(null), []);

	// No modpack search: keep the variables card only.
	if (isMissing(first.error)) {
		return null;
	}

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Modpacks</CardTitle>
				<CardDescription>
					{current
						? `Running ${current.packId} from ${MODPACK_SOURCE_LABELS[current.source]}. Installing another pack replaces it.`
						: "Install a whole pack in one click. The server is backed up first."}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid grid-cols-1 gap-4 py-4">
				<Tabs
					className="gap-4"
					onLand={onLand}
					onValueChange={onSource}
					value={source}
				>
					<TabsList aria-label="Modpack source">
						{sources.map((item) => (
							<TabsTrigger key={item} value={item}>
								{MODPACK_SOURCE_LABELS[item]}
							</TabsTrigger>
						))}
					</TabsList>
					<div className="relative">
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<Input
							aria-label="Search modpacks"
							className="pl-8"
							maxLength={100}
							onChange={onText}
							placeholder={`Search ${MODPACK_SOURCE_LABELS[source]} modpacks…`}
							type="search"
							value={text}
						/>
					</div>
					{/* The sources and the search stay on screen above a new list. */}
					<TabsPanels className="scroll-mt-28">
						{sources.map((item) => (
							<TabsContent
								className="grid grid-cols-1 gap-4"
								key={item}
								value={item}
							>
								<SourcePacks
									last={last}
									onInstall={setInstalling}
									query={query}
									source={item}
								/>
							</TabsContent>
						))}
					</TabsPanels>
				</Tabs>
				{can("power") ? null : (
					<p className="text-muted-foreground text-xs">
						Installing a modpack restarts the server and needs the Power
						permission.
					</p>
				)}
			</CardContent>
			<ModpackInstallDialog hit={installing} onClose={closeInstall} />
		</Card>
	);
}
