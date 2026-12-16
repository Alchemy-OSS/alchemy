"use client";

import { retentionRuleLabel } from "@alchemy/shared/backup-retention";
import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { useCallback, useState } from "react";

import { SkeletonOf } from "@/components/skullet";
import { ApiRequestError } from "@/lib/api-request";
import {
	addonUnavailableText,
	backupStorageKey,
	sellableStorage,
	usageView,
} from "@/lib/panel/backup-storage";
import { backupStorageApi } from "@/lib/panel/backup-storage-api";
import { offsiteUnavailableText } from "@/lib/panel/backups";

import { MeterBar } from "../charts";
import { usePanel } from "../panel-context";
import { BackupRetentionForm } from "./backup-retention-form";
import { BackupSpaceDialog } from "./backup-space-dialog";
import { KeptBackupsList } from "./kept-backups-list";
import { SAMPLE_BACKUP_STORAGE } from "./skeleton-samples";

/** Not-found answers come from servers older than the add-on: show nothing. */
function olderApi(error: unknown): boolean {
	return error instanceof ApiRequestError && error.status === 404;
}

function UsageSection({ dto }: { dto: BackupStorageDto }) {
	const view = usageView(dto);
	const { keptBackups } = dto.allowance;
	// Without a GB limit the number of kept copies is what fills up.
	const percent =
		view.offsitePercent ??
		(keptBackups > 0 ? (dto.usage.offsite.count / keptBackups) * 100 : null);
	const offsiteNote = dto.offsite.enabled
		? null
		: (offsiteUnavailableText(dto.offsite.reason) ??
			"Offsite copies are not set up on this platform, so only local backups are counted.");
	return (
		<div className="grid gap-3">
			<div className="grid max-w-md gap-1.5">
				<div className="flex items-center justify-between gap-3 text-[13px]">
					<span className="text-muted-foreground">{view.offsiteLabel}</span>
					<span className="tabular-nums">{view.keptLabel}</span>
				</div>
				{percent === null ? null : <MeterBar percent={percent} />}
			</div>
			<p className="max-w-prose text-muted-foreground text-xs/relaxed">
				{view.allowanceLabel} {view.localLabel}.
				{offsiteNote ? ` ${offsiteNote}` : null}
			</p>
		</div>
	);
}

/**
 * Backup space in the Backups tab (add-on `backup-storage`): usage of the
 * allowance by local and offsite backups, "Get more backup space", the
 * retention rule and the offsite copies to keep.
 */
export function BackupStorageCard() {
	const { can, server } = usePanel();
	const [buying, setBuying] = useState(false);
	const query = useQuery({
		queryFn: () => backupStorageApi.get(server.id),
		queryKey: backupStorageKey(server.id),
		retry: (count, error) => !olderApi(error) && count < 2,
	});
	const openDialog = useCallback(() => setBuying(true), []);
	if (query.isError && !query.data) {
		return null;
	}
	const renderCard = (dto: BackupStorageDto) => {
		const sellable = sellableStorage(dto);
		const canBuy =
			can("settings") && can("billing") && sellable?.addon.available === true;
		const unavailable = sellable
			? addonUnavailableText(sellable.addon.reason)
			: null;
		return (
			<Card variant="plain">
				<CardHeader>
					<CardTitle>Backup space</CardTitle>
					<CardDescription>
						Offsite copies keep your backups safe in a second location.{" "}
						{retentionRuleLabel(dto.retention)}.
					</CardDescription>
					{canBuy ? (
						<CardAction>
							<Button onClick={openDialog} size="sm" variant="outline">
								<HardDrive /> Get more backup space
							</Button>
						</CardAction>
					) : null}
				</CardHeader>
				<CardContent className="grid gap-5">
					{dto.full ? (
						<Alert>
							<HardDrive />
							<AlertTitle>Backup space is full</AlertTitle>
							<AlertDescription>
								The next offsite copy will not be made. Local backups keep
								working.{" "}
								{canBuy
									? "Get more backup space, or let fewer copies be kept."
									: "Let fewer copies be kept to make room."}
							</AlertDescription>
						</Alert>
					) : null}
					<UsageSection dto={dto} />
					{unavailable ? (
						<p className="text-muted-foreground text-xs">{unavailable}</p>
					) : null}
					{dto.allowance.keptBackups > 0 && can("settings") ? (
						<BackupRetentionForm dto={dto} />
					) : null}
					{dto.allowance.keptBackups > 0 ? <KeptBackupsList dto={dto} /> : null}
				</CardContent>
				{buying && sellable ? (
					<BackupSpaceDialog
						dto={sellable}
						onOpenChange={setBuying}
						open={buying}
					/>
				) : null}
			</Card>
		);
	};
	return (
		<SkeletonOf
			data={query.data}
			id="panel-backup-storage"
			label="Loading backup space"
			sample={SAMPLE_BACKUP_STORAGE}
		>
			{renderCard}
		</SkeletonOf>
	);
}
