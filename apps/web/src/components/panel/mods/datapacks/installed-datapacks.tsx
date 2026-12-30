"use client";

import type {
	DatapackTarget,
	InstalledDatapack,
} from "@alchemy/shared/datapacks";
import type { ModVersion } from "@alchemy/shared/mods";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import {
	ArrowUpCircle,
	Folder,
	Loader2,
	Map as MapIcon,
	Trash2,
} from "lucide-react";
import { useCallback, useState } from "react";

import { Ago } from "@/components/ago-time";
import { datapackKeys, datapackTitle } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";
import { formatBytes } from "@/lib/panel/format";
import { updateAvailable } from "@/lib/panel/mods";

import { usePanel } from "../../panel-context";

const VERSIONS_STALE_MS = 10 * 60_000;

function DatapackRow({
	pack,
	busy,
	onRemove,
	onUpdate,
}: {
	pack: InstalledDatapack;
	busy: boolean;
	onRemove: (pack: InstalledDatapack) => void;
	onUpdate: (pack: InstalledDatapack, version: ModVersion) => void;
}) {
	const { server } = usePanel();
	const projectId = pack.modrinth?.projectId ?? "";
	const versions = useQuery({
		enabled: Boolean(pack.modrinth),
		queryFn: () => datapacksApi.versions(server.id, projectId),
		queryKey: datapackKeys.versions(server.id, projectId),
		staleTime: VERSIONS_STALE_MS,
	});
	const newer = updateAvailable(pack, versions.data?.versions);
	const remove = useCallback(() => onRemove(pack), [onRemove, pack]);
	const update = useCallback(() => {
		if (newer) {
			onUpdate(pack, newer);
		}
	}, [newer, onUpdate, pack]);
	const Icon = pack.folder ? Folder : MapIcon;
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="flex min-w-0 flex-1 items-center gap-3">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
					<Icon className="size-4" />
				</span>
				<div className="min-w-0">
					<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
						<span className="truncate">{datapackTitle(pack)}</span>
						{pack.modrinth ? (
							<Badge variant="outline">{pack.modrinth.versionNumber}</Badge>
						) : null}
						{newer ? (
							<Badge
								title={`Version ${newer.versionNumber}`}
								variant="secondary"
							>
								Update available
							</Badge>
						) : null}
					</p>
					<p className="truncate text-muted-foreground text-xs tabular-nums">
						<span>{pack.fileName}</span>
						{pack.folder ? " · folder" : ` · ${formatBytes(pack.sizeBytes)}`} ·
						changed <Ago at={pack.modifiedAt} />
					</p>
				</div>
			</div>
			<div className="flex shrink-0 items-center gap-1">
				{newer ? (
					<Button disabled={busy} onClick={update} size="sm" variant="outline">
						<ArrowUpCircle /> Update to {newer.versionNumber}
					</Button>
				) : null}
				<Button
					aria-label={`Remove ${datapackTitle(pack)}`}
					disabled={busy}
					onClick={remove}
					size="icon-sm"
					variant="ghost"
				>
					<Trash2 />
				</Button>
			</div>
		</li>
	);
}

/** Zips and folders in the active world's datapacks folder. */
export function InstalledDatapacks({
	target,
	datapacks,
	busy,
	removing,
	onRemove,
	onUpdate,
}: {
	target: DatapackTarget;
	datapacks: InstalledDatapack[];
	busy: boolean;
	removing: boolean;
	onRemove: (pack: InstalledDatapack) => void;
	onUpdate: (pack: InstalledDatapack, version: ModVersion) => void;
}) {
	const [confirm, setConfirm] = useState<InstalledDatapack | null>(null);
	const onOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setConfirm(null);
		}
	}, []);
	const doRemove = useCallback(() => {
		if (confirm) {
			onRemove(confirm);
		}
		setConfirm(null);
	}, [confirm, onRemove]);
	const sorted = datapacks.toSorted((a, b) =>
		datapackTitle(a).localeCompare(datapackTitle(b))
	);
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					Datapacks
					<span className="ml-2 font-normal text-muted-foreground text-sm tabular-nums">
						{datapacks.length}
					</span>
				</CardTitle>
				<CardDescription>
					Datapacks of the world{" "}
					<span className="font-medium">{target.world}</span>, from{" "}
					<span className="font-medium">{target.directory}/</span>. They work on
					every server type, Vanilla included.
				</CardDescription>
			</CardHeader>
			<CardContent className="py-4">
				{sorted.length === 0 ? (
					<p className="py-6 text-center text-muted-foreground text-sm">
						No datapacks in this world yet.
					</p>
				) : (
					<ul className="divide-y divide-background">
						{sorted.map((pack) => (
							<DatapackRow
								busy={busy}
								key={pack.path}
								onRemove={setConfirm}
								onUpdate={onUpdate}
								pack={pack}
							/>
						))}
					</ul>
				)}
			</CardContent>
			<AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Remove {confirm ? datapackTitle(confirm) : ""}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							It is deleted from {target.directory}/. Blocks and terrain it
							already added to the world stay. Reload or restart the server to
							unload it.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							disabled={removing}
							onClick={doRemove}
							variant="destructive"
						>
							{removing ? <Loader2 className="animate-spin" /> : null}
							Remove
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
