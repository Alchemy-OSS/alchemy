"use client";

import type { ModSearchHit, ModVersion } from "@alchemy/shared/mods";
import { primaryModFile } from "@alchemy/shared/mods";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { api } from "@/lib/api";
import { hitSource } from "@/lib/panel/mods";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";
import {
	gameVersionsText,
	VERSIONS_STALE_MS,
	VersionListDialog,
} from "./version-list-dialog";

function modDetails(version: ModVersion): string {
	const required = version.dependencies.filter(
		(dependency) => dependency.dependencyType === "required"
	).length;
	const parts = [gameVersionsText(version), version.loaders.join(", ")];
	if (required > 0) {
		parts.push(`${required} required dependenc${required === 1 ? "y" : "ies"}`);
	}
	return parts.join(" · ");
}

/** Version picker for one project of any source (compatible versions only). */
export function VersionDialog({
	hit,
	installedVersionIds,
	installing,
	onClose,
	onInstall,
}: {
	hit: ModSearchHit | null;
	installedVersionIds: ReadonlySet<string>;
	installing: boolean;
	onClose: () => void;
	onInstall: (hit: ModSearchHit, version: ModVersion) => void;
}) {
	const { server } = usePanel();
	const [pendingId, setPendingId] = useState<string | null>(null);
	const projectId = hit?.projectId ?? "";
	const source = hit ? hitSource(hit) : undefined;
	const query = useQuery({
		enabled: hit !== null,
		queryFn: () => api.mods.versions(server.id, projectId, source),
		queryKey: panelKeys.modVersions(server.id, projectId, source),
		staleTime: VERSIONS_STALE_MS,
	});
	const install = useCallback(
		(target: ModSearchHit, version: ModVersion) => {
			setPendingId(version.id);
			onInstall(target, version);
		},
		[onInstall]
	);

	return (
		<VersionListDialog
			description="Compatible with this server. Required dependencies aren't installed with it: the panel lists what is missing after the install."
			detailsOf={modDetails}
			empty={`No version of ${hit?.title ?? "this project"} supports this server's loader and Minecraft version.`}
			fileOf={primaryModFile}
			hit={hit}
			installedVersionIds={installedVersionIds}
			installingVersionId={installing ? pendingId : null}
			onClose={onClose}
			onInstall={install}
			query={query}
		/>
	);
}
