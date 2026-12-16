"use client";

import type { BackupRetentionRule } from "@alchemy/shared/backup-retention";
import type {
	BackupStorageDto,
	UpdateBackupStorageInput,
} from "@alchemy/shared/backup-storage";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
	backupStorageKey,
	RETENTION_KIND_LABELS,
	type RetentionDraft,
	retentionDraft,
	ruleFromDraft,
} from "@/lib/panel/backup-storage";
import { backupStorageApi } from "@/lib/panel/backup-storage-api";

import { usePanel } from "../panel-context";

const KINDS = Object.keys(
	RETENTION_KIND_LABELS
) as BackupRetentionRule["kind"][];

function NumberField({
	label,
	onChange,
	value,
}: {
	label: string;
	onChange: (value: string) => void;
	value: string;
}) {
	const id = useId();
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(event.target.value),
		[onChange]
	);
	return (
		<div className="grid gap-1.5">
			<Label className="font-normal text-xs" htmlFor={id}>
				{label}
			</Label>
			<Input
				className="h-8 w-24"
				id={id}
				inputMode="numeric"
				min={0}
				onChange={onInput}
				type="number"
				value={value}
			/>
		</div>
	);
}

/**
 * Which offsite copies are kept, and whether scheduled backups are copied
 * offsite by themselves. Saving a rule removes nothing: it runs after the
 * next offsite copy.
 */
export function BackupRetentionForm({ dto }: { dto: BackupStorageDto }) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const kindId = useId();
	const autoId = useId();
	const [draft, setDraft] = useState<RetentionDraft>(() =>
		retentionDraft(dto.retention, dto.allowance.keptBackups)
	);
	const [error, setError] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: (input: UpdateBackupStorageInput) =>
			backupStorageApi.update(server.id, input),
		onError: (cause) => setError(errorMessage(cause)),
		onSuccess: (next, input) => {
			queryClient.setQueryData(backupStorageKey(server.id), next);
			setError(null);
			if (input.retention) {
				toast.success("Saved. The rule runs after the next offsite copy.");
			}
		},
	});
	const onKind = useCallback((value: string | null) => {
		if (value === "keep-last" || value === "daily-weekly") {
			setDraft((prev) => ({ ...prev, kind: value }));
		}
	}, []);
	const onCount = useCallback(
		(count: string) => setDraft((prev) => ({ ...prev, count })),
		[]
	);
	const onDays = useCallback(
		(dailyDays: string) => setDraft((prev) => ({ ...prev, dailyDays })),
		[]
	);
	const onWeeks = useCallback(
		(weeklyWeeks: string) => setDraft((prev) => ({ ...prev, weeklyWeeks })),
		[]
	);
	const onAuto = useCallback(
		(autoOffsite: boolean) => save.mutate({ autoOffsite }),
		[save]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			const result = ruleFromDraft(draft, {
				keptBackups: dto.allowance.keptBackups,
				retentionDays: dto.retentionDays,
			});
			if (!result.ok) {
				setError(result.message);
				return;
			}
			save.mutate({ retention: result.rule });
		},
		[draft, dto, save]
	);
	return (
		<form className="grid gap-4" onSubmit={onSubmit}>
			<div className="flex items-center gap-2">
				<Switch
					checked={dto.autoOffsite}
					disabled={save.isPending}
					id={autoId}
					onCheckedChange={onAuto}
					size="sm"
				/>
				<Label className="font-normal text-sm" htmlFor={autoId}>
					Copy scheduled backups offsite by themselves
				</Label>
			</div>
			<div className="flex flex-wrap items-end gap-3">
				<div className="grid gap-1.5">
					<Label className="font-normal text-xs" htmlFor={kindId}>
						Which offsite copies to keep
					</Label>
					<Select onValueChange={onKind} value={draft.kind}>
						<SelectTrigger className="w-64" id={kindId} size="sm">
							<SelectValue>{RETENTION_KIND_LABELS[draft.kind]}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{KINDS.map((kind) => (
								<SelectItem key={kind} value={kind}>
									{RETENTION_KIND_LABELS[kind]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				{draft.kind === "keep-last" ? (
					<NumberField
						label={`Backups (up to ${dto.allowance.keptBackups})`}
						onChange={onCount}
						value={draft.count}
					/>
				) : (
					<>
						<NumberField
							label="Days"
							onChange={onDays}
							value={draft.dailyDays}
						/>
						<NumberField
							label="Weeks"
							onChange={onWeeks}
							value={draft.weeklyWeeks}
						/>
					</>
				)}
				<Button disabled={save.isPending} size="sm" type="submit">
					{save.isPending ? <Loader2 className="animate-spin" /> : null}
					Save rule
				</Button>
			</div>
			<p className="text-muted-foreground text-xs">
				The newest copy and copies you mark to keep are never removed.
				{dto.retentionDays > 0
					? ` Offsite copies are kept for at most ${dto.retentionDays} days on your plan.`
					: ""}
			</p>
			{error ? (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			) : null}
		</form>
	);
}
