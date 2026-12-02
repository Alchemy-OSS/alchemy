"use client";

import { datapackFile } from "@alchemy/shared/datapacks";
import type { ModSearchHit, ModVersion } from "@alchemy/shared/mods";
import { useQuery } from "@tanstack/react-query";

import { datapackKeys } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";

import { usePanel } from "../../panel-context";
import {
	gameVersionsText,
	VERSIONS_STALE_MS,
	VersionListDialog,
} from "../version-list-dialog";

function datapackDetails(version: ModVersion): string {
	return `Minecraft ${gameVersionsText(version)}`;
}

/** Datapack versions of one project for the server's Minecraft version. */
export function DatapackVersionsDialog({
	hit,
	installedVersionIds,
	installingVersionId,
	onClose,
	onInstall,
}: {
	hit: ModSearchHit | null;
	installedVersionIds: ReadonlySet<string>;
	installingVersionId: string | null;
	onClose: () => void;
	onInstall: (hit: ModSearchHit, version: ModVersion) => void;
}) {
	const { server } = usePanel();
	const projectId = hit?.projectId ?? "";
	const query = useQuery({
		enabled: hit !== null,
		queryFn: () => datapacksApi.versions(server.id, projectId),
		queryKey: datapackKeys.versions(server.id, projectId),
		staleTime: VERSIONS_STALE_MS,
	});

	return (
		<VersionListDialog
			description="Only versions for this server's Minecraft version are listed. Installing one replaces the version already in the world."
			detailsOf={datapackDetails}
			empty={`${hit?.title ?? "This project"} has no datapack for this server's Minecraft version.`}
			fileOf={datapackFile}
			hit={hit}
			installedVersionIds={installedVersionIds}
			installingVersionId={installingVersionId}
			onClose={onClose}
			onInstall={onInstall}
			query={query}
		/>
	);
}
