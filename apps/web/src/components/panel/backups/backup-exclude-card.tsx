"use client";

import {
	BACKUP_EXCLUDE_MAX_PATTERNS,
	BACKUP_EXCLUDE_PRESETS,
	type BackupExcludePresetId,
	type BackupExcludeResponse,
	type BackupExcludeSettings,
	excludePatternTouchesWorld,
	parseExcludePatternLines,
} from "@alchemy/shared/backup-exclude";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Label } from "@alchemy/ui/components/label";
import { Textarea } from "@alchemy/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";
import { SAMPLE_BACKUP_EXCLUDE } from "./skeleton-samples";

const excludeKey = (serverId: string) =>
	[...panelKeys.backups(serverId), "exclude"] as const;

function sameSettings(
	a: BackupExcludeSettings,
	b: { patterns: string[]; presets: BackupExcludePresetId[] }
): boolean {
	return (
		a.presets.length === b.presets.length &&
		a.presets.every((id) => b.presets.includes(id)) &&
		a.patterns.join("\n") === b.patterns.join("\n")
	);
}

function PresetRow({
	checked,
	description,
	disabled,
	id,
	label,
	onToggle,
}: {
	checked: boolean;
	description: string;
	disabled: boolean;
	id: BackupExcludePresetId;
	label: string;
	onToggle: (id: BackupExcludePresetId, checked: boolean) => void;
}) {
	const inputId = useId();
	const onCheckedChange = useCallback(
		(next: boolean) => onToggle(id, next),
		[id, onToggle]
	);
	return (
		<div className="flex items-start gap-3">
			<Checkbox
				checked={checked}
				disabled={disabled}
				id={inputId}
				onCheckedChange={onCheckedChange}
			/>
			<Label className="grid gap-0.5" htmlFor={inputId}>
				<span>{label}</span>
				<span className="font-normal text-muted-foreground text-xs">
					{description}
				</span>
			</Label>
		</div>
	);
}

function ExcludeForm({ initial }: { initial: BackupExcludeSettings }) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const textId = useId();
	const [presets, setPresets] = useState<BackupExcludePresetId[]>(
		initial.presets
	);
	const [text, setText] = useState(initial.patterns.join("\n"));
	const parsed = useMemo(() => parseExcludePatternLines(text), [text]);
	const touchesWorld = useMemo(
		() => parsed.patterns.filter(excludePatternTouchesWorld),
		[parsed.patterns]
	);
	const save = useMutation({
		mutationFn: () =>
			api.backups.setExclude(server.id, {
				patterns: parsed.patterns,
				presets,
			}),
		onError: (error) => toast.error(`Could not save: ${errorMessage(error)}`),
		onSuccess: (response) => {
			queryClient.setQueryData<BackupExcludeResponse>(
				excludeKey(server.id),
				response
			);
			toast.success("Saved. The next backup leaves these out.");
		},
	});
	const onToggle = useCallback(
		(id: BackupExcludePresetId, checked: boolean) =>
			setPresets((prev) =>
				checked
					? [...prev.filter((p) => p !== id), id]
					: prev.filter((p) => p !== id)
			),
		[]
	);
	const onText = useCallback(
		(event: React.ChangeEvent<HTMLTextAreaElement>) =>
			setText(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			save.mutate();
		},
		[save]
	);
	const unchanged = sameSettings(initial, {
		patterns: parsed.patterns,
		presets,
	});
	const invalid = parsed.problems.length > 0;
	return (
		<form className="grid gap-4" onSubmit={onSubmit}>
			<div className="grid gap-3 sm:grid-cols-2">
				{BACKUP_EXCLUDE_PRESETS.map((preset) => (
					<PresetRow
						checked={presets.includes(preset.id)}
						description={preset.description}
						disabled={save.isPending}
						id={preset.id}
						key={preset.id}
						label={preset.label}
						onToggle={onToggle}
					/>
				))}
			</div>
			<div className="grid gap-1.5">
				<Label htmlFor={textId}>Your own list</Label>
				<Textarea
					aria-invalid={invalid}
					className="min-h-24 text-xs"
					disabled={save.isPending}
					id={textId}
					onChange={onText}
					placeholder={"exports\n*.zip\n/plugins/MyPlugin/cache"}
					spellCheck={false}
					value={text}
				/>
				<p className="text-muted-foreground text-xs">
					One file or folder per line, up to {BACKUP_EXCLUDE_MAX_PATTERNS}. A
					name alone matches it in every folder; start with / to match only in
					the main folder. * stands for any characters in a name, ** for any
					number of folders.
				</p>
				{parsed.problems.map((problem) => (
					<p className="text-destructive text-xs" key={problem}>
						{problem}
					</p>
				))}
				{touchesWorld.length > 0 ? (
					<p className="text-amber-600 text-xs dark:text-amber-500">
						Careful, this also leaves out world files: {touchesWorld.join(", ")}
						. Backups made with this list cannot bring them back.
					</p>
				) : null}
			</div>
			<div className="flex justify-end">
				<Button
					disabled={unchanged || invalid || save.isPending}
					size="sm"
					type="submit"
				>
					{save.isPending ? <Loader2 className="animate-spin" /> : null}
					Save
				</Button>
			</div>
		</form>
	);
}

/**
 * "What to leave out" on the Backups tab (permission `backups`, agent
 * feature "backup-exclude"). Shown while the server is awake: the list lives
 * on the server.
 */
export function BackupExcludeCard() {
	const { server } = usePanel();
	const query = useQuery({
		queryFn: () => api.backups.exclude(server.id),
		queryKey: excludeKey(server.id),
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status < 500) && count < 2,
	});
	const outdated =
		query.error instanceof ApiRequestError &&
		query.error.code === "agent_outdated";
	let body: React.ReactNode;
	if (outdated) {
		body = (
			<p className="text-muted-foreground text-sm">
				This needs a newer server agent. Redeploy the server to update it. Until
				then backups keep everything.
			</p>
		);
	} else if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load the list: {errorMessage(query.error)}
			</p>
		);
	} else {
		body = (
			<SkeletonOf
				data={query.data?.settings}
				id="panel-backup-exclude"
				label="Loading the list"
				sample={SAMPLE_BACKUP_EXCLUDE}
			>
				{(settings) => (
					<ExcludeForm
						initial={settings}
						key={`${settings.presets.join(",")}|${settings.patterns.join("\n")}`}
					/>
				)}
			</SkeletonOf>
		);
	}
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>What to leave out</CardTitle>
				<CardDescription>
					Backups skip these files and folders, so they are smaller and faster.
					Restoring a backup never deletes them. The ready-made choices never
					leave out world files.
				</CardDescription>
			</CardHeader>
			<CardContent>{body}</CardContent>
		</Card>
	);
}
