"use client";

import {
	type InstalledMod,
	type ModSearchHit,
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
import { Tabs, TabsList, TabsTrigger } from "@alchemy/ui/components/tabs";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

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
	useSearchPaging,
} from "./modrinth-browse";
import { VersionDialog } from "./version-dialog";

const SEARCH_STALE_MS = 60_000;

/** The source tab lives in the address (`?source=hangar`) for Back and reload. */
const readSource = oneOf<PluginSource>(PluginSourceSchema.options, "modrinth");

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
	const paging = useSearchPaging(source);
	const { offset, query, sort } = paging;

	const search = useQuery({
		placeholderData: keepPreviousData,
		queryFn: () =>
			api.mods.search(server.id, {
				limit: SEARCH_PAGE_SIZE,
				offset,
				query,
				sort,
				source,
			}),
		queryKey: panelKeys.modSearch(server.id, { offset, query, sort, source }),
		staleTime: SEARCH_STALE_MS,
	});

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
		(value: unknown) => setSource(readSource(String(value))),
		[setSource]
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

	const { data } = search;
	const kindLabel = target.kind === "plugin" ? "plugins" : "mods";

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
					<Tabs onValueChange={onSource} value={source}>
						<TabsList aria-label="Plugin source">
							{sources.map((item) => (
								<TabsTrigger key={item} value={item}>
									{PLUGIN_SOURCE_LABELS[item]}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
				) : null}
				<SearchToolbar
					label={kindLabel}
					onSort={paging.onSort}
					onText={paging.onText}
					sort={source === "modrinth" ? sort : "relevance"}
					sortDisabled={source !== "modrinth"}
					text={paging.text}
				/>
				<SearchResults
					empty={`No ${kindLabel} match${query ? ` "${query}"` : ""}.`}
					error={search.error}
					hitCount={data?.hits.length ?? 0}
					isError={search.isError}
					isPending={search.isPending}
				>
					{data?.hits.map((hit) => (
						<SearchResultCard
							categories={hit.categories.filter(
								(category) => !loaders.has(category)
							)}
							hit={hit}
							installed={installedProjects.has(projectKey(hit))}
							installing={installingProjectId === hit.projectId}
							key={hit.projectId}
							onInstall={quickInstall}
							onVersions={setVersionsFor}
						/>
					))}
				</SearchResults>
				<SearchPager
					fetching={search.isFetching}
					offset={offset}
					onNext={paging.next}
					onPrev={paging.prev}
					total={data?.totalHits ?? 0}
				/>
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
