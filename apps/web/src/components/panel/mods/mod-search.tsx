"use client";

import {
	type InstalledMod,
	type ModSearchHit,
	type ModSort,
	type ModTarget,
	type ModVersion,
	type PluginSource,
	PluginSourceSchema,
	pluginSourcesFor,
} from "@alchemy/shared/mods";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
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
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { api } from "@/lib/api";
import {
	installedProjectKeys,
	PLUGIN_SOURCE_LABELS,
	projectKey,
} from "@/lib/panel/mods";
import { panelKeys } from "@/lib/panel/queries";
import { oneOf } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

import { usePanel } from "../panel-context";
import {
	SEARCH_PAGE_SIZE,
	SearchPager,
	SearchResultCard,
	SearchResults,
	SearchToolbar,
	useSearchInput,
	useSearchPage,
} from "./modrinth-browse";
import { VersionDialog } from "./version-dialog";

const SEARCH_STALE_MS = 60_000;

/** The source tab lives in the address (`?source=hangar`) for Back and reload. */
const readSource = oneOf<PluginSource>(PluginSourceSchema.options, "modrinth");

/** One page of results of one source. */
function searchOptions(
	serverId: string,
	search: { offset: number; query: string; sort: ModSort; source: PluginSource }
) {
	return queryOptions({
		queryFn: () =>
			api.mods.search(serverId, { ...search, limit: SEARCH_PAGE_SIZE }),
		queryKey: panelKeys.modSearch(serverId, search),
		staleTime: SEARCH_STALE_MS,
	});
}

type Results = Awaited<ReturnType<typeof api.mods.search>>;

/** What one source found, page by page. */
function SourceResults({
	card,
	kindLabel,
	last,
	query,
	sort,
	source,
}: {
	/** One result; its loaders, installs and dialog belong to the whole card. */
	card: (hit: ModSearchHit) => React.ReactNode;
	kindLabel: string;
	/** The results shown last, of any source. */
	last: RefObject<Results | undefined>;
	query: string;
	sort: ModSort;
	source: PluginSource;
}) {
	const { server } = usePanel();
	const { next, offset, prev } = useSearchPage(query, sort);
	const search = useQuery({
		...searchOptions(server.id, { offset, query, sort, source }),
		// A wide screen keeps the old results until the new ones are there. On a
		// phone this pane can slide in next to another source, so it waits.
		placeholderData: (previous: Results | undefined) =>
			previous ?? (last.current && !onPhone() ? last.current : undefined),
	});
	const { data } = search;
	useEffect(() => {
		last.current = data;
	}, [data, last]);
	return (
		<>
			<SearchResults
				empty={`No ${kindLabel} match${query ? ` "${query}"` : ""}.`}
				error={search.error}
				hitCount={data?.hits.length ?? 0}
				isError={search.isError}
				isPending={search.isPending}
			>
				{data?.hits.map(card)}
			</SearchResults>
			<SearchPager
				fetching={search.isFetching}
				offset={offset}
				onNext={next}
				onPrev={prev}
				total={data?.totalHits ?? 0}
			/>
		</>
	);
}

/** Modrinth search filtered to the server's loader and Minecraft version (F4). */
export function ModSearch({
	target,
	installed,
	installingProjectId,
	onInstall,
}: {
	target: ModTarget;
	installed: InstalledMod[];
	installingProjectId: string | null;
	onInstall: (hit: ModSearchHit, version?: ModVersion) => void;
}) {
	const { server } = usePanel();
	const sources = pluginSourcesFor(target);
	const [picked, setSource] = useUrlParam("source", readSource, "modrinth");
	const source = sources.includes(picked) ? picked : "modrinth";
	const [versionsFor, setVersionsFor] = useState<ModSearchHit | null>(null);
	const { onSort, onText, query, sort, text } = useSearchInput();
	const last = useRef<Results>(undefined);
	const queryClient = useQueryClient();

	const installedProjects = useMemo(
		() => installedProjectKeys(installed),
		[installed]
	);
	const installedVersions = useMemo(
		() =>
			new Set(
				installed.flatMap((mod) =>
					mod.modrinth ? [mod.modrinth.versionId] : []
				)
			),
		[installed]
	);
	const loaders = useMemo(() => new Set(target.loaders), [target.loaders]);

	const onSource = useCallback(
		(value: string) => setSource(readSource(value)),
		[setSource]
	);
	const onLand = useCallback(
		(neighbours: string[]) => {
			for (const each of neighbours.map(readSource)) {
				queryClient.prefetchQuery(
					searchOptions(server.id, { offset: 0, query, sort, source: each })
				);
			}
		},
		[query, queryClient, server.id, sort]
	);
	const quickInstall = useCallback(
		(hit: ModSearchHit) => onInstall(hit),
		[onInstall]
	);
	const closeVersions = useCallback(() => setVersionsFor(null), []);
	const installVersion = useCallback(
		(hit: ModSearchHit, version: ModVersion) => onInstall(hit, version),
		[onInstall]
	);

	const kindLabel = target.kind === "plugin" ? "plugins" : "mods";
	const card = useCallback(
		(hit: ModSearchHit) => (
			<SearchResultCard
				categories={hit.categories.filter((category) => !loaders.has(category))}
				hit={hit}
				installed={installedProjects.has(projectKey(hit))}
				installing={installingProjectId === hit.projectId}
				key={hit.projectId}
				onInstall={quickInstall}
				onVersions={setVersionsFor}
			/>
		),
		[installedProjects, installingProjectId, loaders, quickInstall]
	);
	const toolbar = (
		<SearchToolbar
			label={kindLabel}
			onSort={onSort}
			onText={onText}
			sort={source === "modrinth" ? sort : "relevance"}
			sortDisabled={source !== "modrinth"}
			text={text}
		/>
	);
	const results = (of: PluginSource) => (
		<SourceResults
			card={card}
			kindLabel={kindLabel}
			last={last}
			query={query}
			sort={sort}
			source={of}
		/>
	);

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Browse {kindLabel}</CardTitle>
				<CardDescription>
					From {PLUGIN_SOURCE_LABELS[source]}, filtered to{" "}
					{target.loaders.join(" / ")}
					{target.gameVersion ? ` for Minecraft ${target.gameVersion}` : ""}.
					Files install into{" "}
					<span className="font-medium">{target.directory}/</span>.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid grid-cols-1 gap-4 py-4">
				{sources.length > 1 ? (
					<Tabs
						className="gap-4"
						onLand={onLand}
						onValueChange={onSource}
						value={source}
					>
						<TabsList aria-label="Plugin source">
							{sources.map((item) => (
								<TabsTrigger key={item} value={item}>
									{PLUGIN_SOURCE_LABELS[item]}
								</TabsTrigger>
							))}
						</TabsList>
						{toolbar}
						{/* The sources and the search stay on screen above a new list. */}
						<TabsPanels className="scroll-mt-40">
							{sources.map((item) => (
								<TabsContent
									className="grid grid-cols-1 gap-4"
									key={item}
									value={item}
								>
									{results(item)}
								</TabsContent>
							))}
						</TabsPanels>
					</Tabs>
				) : (
					<>
						{toolbar}
						{results(source)}
					</>
				)}
			</CardContent>
			<VersionDialog
				hit={versionsFor}
				installedVersionIds={installedVersions}
				installing={installingProjectId !== null}
				onClose={closeVersions}
				onInstall={installVersion}
			/>
		</Card>
	);
}
