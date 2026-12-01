"use client";

import { datapackFile } from "@alchemy/shared/datapacks";
import type { ModSearchHit, ModVersion } from "@alchemy/shared/mods";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useCallback } from "react";

import { errorMessage } from "@/lib/errors";
import { datapackKeys } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";
import { formatBytes, formatDateTime } from "@/lib/panel/format";
import { formatCount, sortVersions } from "@/lib/panel/mods";

import { usePanel } from "../../panel-context";

const VERSIONS_STALE_MS = 10 * 60_000;
const SHOWN_GAME_VERSIONS = 6;

function VersionRow({
	version,
	installed,
	installing,
	onInstall,
}: {
	version: ModVersion;
	installed: boolean;
	installing: boolean;
	onInstall: (version: ModVersion) => void;
}) {
	const onClick = useCallback(() => onInstall(version), [onInstall, version]);
	const file = datapackFile(version);
	const more = version.gameVersions.length > SHOWN_GAME_VERSIONS ? "…" : "";
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="min-w-0 flex-1 space-y-1">
				<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
					{version.versionNumber}
					{version.versionType === "release" ? null : (
						<Badge className="capitalize" variant="outline">
							{version.versionType}
						</Badge>
					)}
					{installed ? <Badge variant="secondary">Installed</Badge> : null}
				</p>
				<p className="truncate text-muted-foreground text-xs">
					Minecraft{" "}
					{version.gameVersions.slice(0, SHOWN_GAME_VERSIONS).join(", ")}
					{more}
				</p>
				<p className="text-muted-foreground text-xs">
					{formatDateTime(version.datePublished)} ·{" "}
					{formatCount(version.downloads)} downloads
					{file ? ` · ${formatBytes(file.size)}` : ""}
				</p>
			</div>
			<Button
				disabled={installing || installed || !file}
				onClick={onClick}
				size="sm"
				variant="outline"
			>
				{installing ? <Loader2 className="animate-spin" /> : <Download />}
				Install
			</Button>
		</li>
	);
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
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	const install = useCallback(
		(version: ModVersion) => {
			if (hit) {
				onInstall(hit, version);
			}
		},
		[hit, onInstall]
	);
	const versions = sortVersions(query.data?.versions ?? []);

	let body: React.ReactNode;
	if (query.isPending) {
		body = (
			<div className="space-y-2">
				<Skeleton className="h-14" />
				<Skeleton className="h-14" />
			</div>
		);
	} else if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load versions: {errorMessage(query.error)}
			</p>
		);
	} else if (versions.length === 0) {
		body = (
			<p className="text-muted-foreground text-sm">
				{hit?.title} has no datapack for this server's Minecraft version.
			</p>
		);
	} else {
		body = (
			<ul className="max-h-[55vh] divide-y overflow-y-auto pr-1">
				{versions.map((version) => (
					<VersionRow
						installed={installedVersionIds.has(version.id)}
						installing={installingVersionId === version.id}
						key={version.id}
						onInstall={install}
						version={version}
					/>
				))}
			</ul>
		);
	}

	return (
		<Dialog onOpenChange={onOpenChange} open={hit !== null}>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{hit?.title} versions</DialogTitle>
					<DialogDescription>
						Only versions for this server's Minecraft version are listed.
						Installing one replaces the version already in the world.
					</DialogDescription>
				</DialogHeader>
				{body}
			</DialogContent>
		</Dialog>
	);
}
