"use client";

import type { InstalledDatapack } from "@alchemy/shared/datapacks";
import type { ModSearchHit, ModVersion } from "@alchemy/shared/mods";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { useQuery } from "@tanstack/react-query";
import { Map as MapIcon, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { SkeletonOf } from "@/components/skullet";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	datapackInstallInput,
	datapackKeys,
	datapackTitle,
	installedVersionIds,
} from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";
import { useAgentView } from "../../agent-gate";
import { agentAvailable, usePanel } from "../../panel-context";
import { SAMPLE_INSTALLED_DATAPACKS } from "../skeleton-samples";
import { DatapackSearch } from "./datapack-search";
import { DatapackVersionsDialog } from "./datapack-versions-dialog";
import { InstalledDatapacks } from "./installed-datapacks";
import { ReloadNotice } from "./reload-notice";
import {
	type DatapackInstallRequest,
	useDatapackActions,
} from "./use-datapack-actions";

const NOT_FOUND = 404;

/**
 * Datapacks of the active world (parity gap 21), Minecraft Java only:
 * installed list with update and remove, Modrinth search, version picker
 * and the reload notice after a change.
 */
export function DatapacksSection() {
	const { server } = usePanel();
	const [changed, setChanged] = useState(false);
	const [installing, setInstalling] = useState<{
		projectId: string;
		versionId: string | null;
	} | null>(null);
	const [versionsFor, setVersionsFor] = useState<ModSearchHit | null>(null);
	const { view } = useAgentView();
	const query = useQuery({
		enabled: agentAvailable(server),
		queryFn: () => datapacksApi.list(server.id),
		queryKey: datapackKeys.list(server.id),
	});
	const onChanged = useCallback(() => setChanged(true), []);
	const dismiss = useCallback(() => setChanged(false), []);
	const { install, remove } = useDatapackActions(onChanged);
	const installed = query.data?.datapacks ?? [];

	const start = useCallback(
		(request: DatapackInstallRequest) => {
			setInstalling({
				projectId: request.projectId,
				versionId: request.versionId ?? null,
			});
			install.mutate(request, { onSettled: () => setInstalling(null) });
		},
		[install]
	);
	const onInstallHit = useCallback(
		(hit: ModSearchHit, version?: ModVersion) =>
			start({
				...datapackInstallInput(installed, hit.projectId, version?.id),
				title: hit.title,
			}),
		[installed, start]
	);
	const onUpdate = useCallback(
		(pack: InstalledDatapack, version: ModVersion) => {
			if (pack.modrinth) {
				start({
					projectId: pack.modrinth.projectId,
					replaces: pack.fileName,
					title: datapackTitle(pack),
					versionId: version.id,
				});
			}
		},
		[start]
	);
	const onRemove = useCallback(
		(pack: InstalledDatapack) => remove.mutate(pack),
		[remove]
	);
	const closeVersions = useCallback(() => setVersionsFor(null), []);
	const projectIds = useMemo(
		() =>
			new Set(
				installed.flatMap((pack) =>
					pack.modrinth ? [pack.modrinth.projectId] : []
				)
			),
		[installed]
	);
	const versionIds = useMemo(() => installedVersionIds(installed), [installed]);

	if (view === "closed") {
		return (
			<Alert>
				<MapIcon />
				<AlertTitle>Datapacks need the server awake</AlertTitle>
				<AlertDescription>
					Wake or start the server to see and install datapacks.
				</AlertDescription>
			</Alert>
		);
	}
	if (query.isError) {
		// An older API without datapack routes: hide the section.
		if (
			query.error instanceof ApiRequestError &&
			query.error.status === NOT_FOUND
		) {
			return null;
		}
		return (
			<Alert variant="destructive">
				<TriangleAlert />
				<AlertTitle>Couldn't load datapacks</AlertTitle>
				<AlertDescription>{errorMessage(query.error)}</AlertDescription>
			</Alert>
		);
	}
	return (
		<SkeletonOf
			data={query.data}
			id="panel-datapacks"
			label="Loading datapacks"
			sample={SAMPLE_INSTALLED_DATAPACKS}
		>
			{({ datapacks, reason, target }, isSample) =>
				target ? (
					<div className="grid grid-cols-1 gap-4">
						{changed ? <ReloadNotice onDismiss={dismiss} /> : null}
						<InstalledDatapacks
							busy={install.isPending || remove.isPending}
							datapacks={datapacks}
							onRemove={onRemove}
							onUpdate={onUpdate}
							removing={remove.isPending}
							target={target}
						/>
						{isSample ? null : (
							<>
								<DatapackSearch
									installedProjectIds={projectIds}
									installingProjectId={installing?.projectId ?? null}
									onInstall={onInstallHit}
									onVersions={setVersionsFor}
									target={target}
								/>
								<DatapackVersionsDialog
									gameVersion={target.gameVersion}
									hit={versionsFor}
									installedVersionIds={versionIds}
									installingVersionId={installing?.versionId ?? null}
									onClose={closeVersions}
									onInstall={onInstallHit}
								/>
							</>
						)}
					</div>
				) : (
					<Alert>
						<MapIcon />
						<AlertTitle>Datapacks aren't available here</AlertTitle>
						<AlertDescription>{reason}</AlertDescription>
					</Alert>
				)
			}
		</SkeletonOf>
	);
}
