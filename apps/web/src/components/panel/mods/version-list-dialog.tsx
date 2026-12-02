"use client";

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
import { Download, Loader2 } from "lucide-react";
import { useCallback } from "react";

import { errorMessage } from "@/lib/errors";
import { formatBytes, formatDateTime } from "@/lib/panel/format";
import { formatCount, sortVersions } from "@/lib/panel/mods";

/**
 * The version picker that mods, plugins and datapacks share: one row per
 * version with its install button, and the dialog with its loading, error
 * and empty states. Each caller says which file a version installs and
 * what the rows and the dialog say.
 */

/** Game versions listed on a row before "…". */
export const SHOWN_GAME_VERSIONS = 6;
/** How long a project's version list stays fresh. */
export const VERSIONS_STALE_MS = 10 * 60_000;

const TYPE_VARIANT: Record<
	ModVersion["versionType"],
	"default" | "secondary" | "outline"
> = {
	alpha: "outline",
	beta: "secondary",
	release: "default",
};

/** "1.21.4, 1.21.3, …" for a row. */
export function gameVersionsText(version: ModVersion): string {
	const shown = version.gameVersions.slice(0, SHOWN_GAME_VERSIONS).join(", ");
	return version.gameVersions.length > SHOWN_GAME_VERSIONS
		? `${shown}…`
		: shown;
}

function VersionRow({
	details,
	file,
	installed,
	installing,
	onInstall,
	version,
}: {
	/** Extra text after date, downloads and size. */
	details: string;
	file: { size: number } | null | undefined;
	installed: boolean;
	installing: boolean;
	onInstall: (version: ModVersion) => void;
	version: ModVersion;
}) {
	const onClick = useCallback(() => onInstall(version), [onInstall, version]);
	return (
		<li className="flex flex-col gap-2 rounded-lg bg-muted px-3 py-3 sm:flex-row sm:items-center">
			<div className="min-w-0 flex-1 space-y-1">
				<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
					{version.versionNumber}
					<Badge
						className="capitalize"
						variant={TYPE_VARIANT[version.versionType]}
					>
						{version.versionType}
					</Badge>
					{installed ? <Badge variant="secondary">Installed</Badge> : null}
				</p>
				<p className="truncate text-muted-foreground text-xs">{details}</p>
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

/** Versions of one project, newest first, each with an install button. */
export function VersionListDialog({
	description,
	detailsOf,
	empty,
	fileOf,
	hit,
	installedVersionIds,
	installingVersionId,
	onClose,
	onInstall,
	query,
}: {
	description: string;
	/** The game versions and loaders line of a row. */
	detailsOf: (version: ModVersion) => string;
	/** Text when no version fits the server. */
	empty: string;
	/** The file a version installs; a version without one cannot be installed. */
	fileOf: (version: ModVersion) => { size: number } | null | undefined;
	hit: ModSearchHit | null;
	installedVersionIds: ReadonlySet<string>;
	installingVersionId: string | null;
	onClose: () => void;
	onInstall: (hit: ModSearchHit, version: ModVersion) => void;
	query: {
		data: { versions: ModVersion[] } | undefined;
		error: unknown;
		isError: boolean;
		isPending: boolean;
	};
}) {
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
		body = <p className="text-muted-foreground text-sm">{empty}</p>;
	} else {
		body = (
			<ul className="grid max-h-[55vh] gap-1.5 overflow-y-auto pr-1">
				{versions.map((version) => (
					<VersionRow
						details={detailsOf(version)}
						file={fileOf(version)}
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
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{body}
			</DialogContent>
		</Dialog>
	);
}
