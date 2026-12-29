"use client";

import type { FastDlDto } from "@alchemy/shared/fastdl";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { useCallback, useId } from "react";
import { toast } from "sonner";

import { CopyButton } from "@/components/copy-button";
import { SkeletonOf } from "@/components/skullet";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	fastDlApi,
	fastDlKey,
	fastDlOffered,
	fastDlPollMs,
	fastDlStatusText,
	fastDlVisible,
	SKIPPED_SHOWN,
	skipReasonText,
} from "@/lib/panel/fastdl";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import { SAMPLE_FASTDL } from "./skeleton-samples";

function SkippedFiles({ dto }: { dto: FastDlDto }) {
	if (dto.skippedCount === 0) {
		return null;
	}
	const shown = dto.skipped.slice(0, SKIPPED_SHOWN);
	const more = dto.skippedCount - shown.length;
	return (
		<div className="grid gap-1 text-sm">
			<p className="font-medium">Not copied</p>
			<ul className="grid gap-1 text-muted-foreground text-xs">
				{shown.map(({ path, reason }) => (
					<li className="min-w-0 break-words" key={`${path}:${reason}`}>
						<span className="font-mono text-foreground">{path}</span>:{" "}
						{skipReasonText(reason, dto.limits)}
					</li>
				))}
				{more > 0 ? <li>and {more} more</li> : null}
			</ul>
		</div>
	);
}

function FastDlForm({ dto }: { dto: FastDlDto }) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const formatDateTime = useFormatDateTime();
	const id = useId();
	const onSaved = useCallback(
		(next: FastDlDto) => queryClient.setQueryData(fastDlKey(server.id), next),
		[queryClient, server.id]
	);
	const change = useMutation({
		mutationFn: (enabled: boolean) => fastDlApi.set(server.id, enabled),
		onError: (error) => toast.error(`Could not save: ${errorMessage(error)}`),
		onSuccess: onSaved,
	});
	const sync = useMutation({
		mutationFn: () => fastDlApi.sync(server.id),
		onError: (error) =>
			toast.error(`Could not check the files: ${errorMessage(error)}`),
		onSuccess: onSaved,
	});
	const onChange = useCallback(
		(enabled: boolean) => change.mutate(enabled),
		[change]
	);
	const onSync = useCallback(() => sync.mutate(), [sync]);
	const busy = change.isPending || sync.isPending;
	const syncing = dto.state === "syncing";
	const trial = !dto.enabled && dto.unavailable === "trial";
	return (
		<>
			<CardContent className="grid gap-4 py-4">
				<div className="flex items-start gap-3">
					<Switch
						checked={dto.enabled}
						disabled={busy || trial}
						id={id}
						onCheckedChange={onChange}
					/>
					<Label className="grid gap-0.5" htmlFor={id}>
						<span>Send custom files over the web</span>
						<span className="font-normal text-muted-foreground text-xs">
							{trial
								? "Not available during the free trial."
								: "Maps, materials, models, sounds and particles become public. Configs, logs and plugins never do. Turning this off removes the public copies."}
						</span>
					</Label>
				</div>
				<p
					aria-live="polite"
					className={
						dto.state === "error"
							? "text-destructive text-sm"
							: "text-muted-foreground text-sm"
					}
				>
					{fastDlStatusText(dto, formatDateTime)}
				</p>
				{dto.url ? (
					<div className="grid gap-1.5">
						<p className="text-muted-foreground text-xs">
							Set for you as <code>sv_downloadurl</code> in server.cfg
						</p>
						<div className="flex min-w-0 items-center gap-2">
							<code className="min-w-0 break-all text-xs">{dto.url}</code>
							<CopyButton label="Copy address" value={dto.url} />
						</div>
					</div>
				) : null}
				{dto.enabled ? <SkippedFiles dto={dto} /> : null}
			</CardContent>
			{dto.enabled ? (
				<CardFooter className="flex flex-wrap justify-end gap-2">
					<Button disabled={busy || syncing} onClick={onSync} variant="outline">
						{sync.isPending || syncing ? (
							<Loader2 className="animate-spin" />
						) : (
							<RefreshCw />
						)}
						Check for changes
					</Button>
				</CardFooter>
			) : null}
		</>
	);
}

/**
 * FastDL of Source games (issue #81): one switch, the state of the copies
 * and the files that were left out. Shows nothing for other games and until
 * the feature is released.
 */
export function FastDlCard() {
	const { server, game } = usePanel();
	const offered = fastDlOffered(game.id);
	const query = useQuery({
		enabled: offered,
		queryFn: () => fastDlApi.get(server.id),
		queryKey: fastDlKey(server.id),
		refetchInterval: ({ state }) => fastDlPollMs(state.data),
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status < 500) && count < 2,
	});
	if (
		!offered ||
		(query.isError && !query.data) ||
		(query.data && !fastDlVisible(query.data))
	) {
		return null;
	}
	return (
		<SkeletonOf
			data={query.data}
			id="panel-fastdl"
			label="Loading fast download settings"
			sample={SAMPLE_FASTDL}
		>
			{(dto) => (
				<Card>
					<CardHeader>
						<CardTitle>Fast downloads (FastDL)</CardTitle>
						<CardDescription>
							Players get your custom maps and files much faster when they join.
						</CardDescription>
					</CardHeader>
					<FastDlForm dto={dto} />
				</Card>
			)}
		</SkeletonOf>
	);
}
