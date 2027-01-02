"use client";

import {
	DATAPACK_LOADER,
	type DatapackTarget,
} from "@alchemy/shared/datapacks";
import type { ModSearchHit } from "@alchemy/shared/mods";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { datapackKeys } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";

import { usePanel } from "../../panel-context";
import {
	SEARCH_PAGE_SIZE,
	SearchPager,
	SearchResultCard,
	SearchResults,
	SearchToolbar,
	useSearchInput,
	useSearchPage,
} from "../modrinth-browse";

const SEARCH_STALE_MS = 60_000;

function datapackCategories(hit: ModSearchHit): string[] {
	return hit.categories.filter((category) => category !== DATAPACK_LOADER);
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
	const { onSort, onText, query, sort, text } = useSearchInput("datapack-sort");
	const { next, offset, prev } = useSearchPage(query, sort);

	const search = useQuery({
		placeholderData: keepPreviousData,
		queryFn: () =>
			datapacksApi.search(server.id, {
				limit: SEARCH_PAGE_SIZE,
				offset,
				query,
				sort,
			}),
		queryKey: datapackKeys.search(server.id, { offset, query, sort }),
		staleTime: SEARCH_STALE_MS,
	});
	const { data } = search;

	return (
		<Card variant="plain">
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
			<CardContent className="grid grid-cols-1 gap-4 py-4">
				<SearchToolbar
					label="datapacks"
					onSort={onSort}
					onText={onText}
					sort={sort}
					text={text}
				/>
				<SearchResults
					empty={`No datapacks match${query ? ` "${query}"` : ""}.`}
					error={search.error}
					hitCount={data?.hits.length ?? 0}
					isError={search.isError}
					isPending={search.isPending}
				>
					{data?.hits.map((hit) => (
						<SearchResultCard
							categories={datapackCategories(hit)}
							hit={hit}
							installed={installedProjectIds.has(hit.projectId)}
							installing={installingProjectId === hit.projectId}
							key={hit.projectId}
							onInstall={onInstall}
							onVersions={onVersions}
						/>
					))}
				</SearchResults>
				<SearchPager
					fetching={search.isFetching}
					offset={offset}
					onNext={next}
					onPrev={prev}
					total={data?.totalHits ?? 0}
				/>
			</CardContent>
		</Card>
	);
}
