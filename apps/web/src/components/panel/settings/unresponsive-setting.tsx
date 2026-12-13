"use client";

import type {
	UnresponsiveAction,
	UnresponsiveSettingsDto,
} from "@alchemy/shared/unresponsive";
import { CardContent } from "@alchemy/ui/components/card";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { errorMessage, isUnsupportedRoute } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";
import {
	UNRESPONSIVE_OPTIONS,
	unresponsiveAgentNote,
	unresponsiveExplainer,
	unresponsiveOption,
} from "@/lib/panel/unresponsive";
import { unresponsiveApi } from "@/lib/panel/unresponsive-api";

import { usePanel } from "../panel-context";
import { SAMPLE_UNRESPONSIVE } from "./skeleton-samples";

function optionLabel(value: UnresponsiveAction): string {
	return unresponsiveOption(value).label;
}

function SettingBody({
	onChange,
	saving,
	settings,
}: {
	onChange: (value: UnresponsiveAction | null) => void;
	saving: boolean;
	settings: UnresponsiveSettingsDto;
}) {
	const selectId = useId();
	const hintId = useId();
	const note = unresponsiveAgentNote(settings);
	return (
		<div className="grid gap-2">
			<Label htmlFor={selectId}>When the server stops answering</Label>
			<Select
				disabled={saving}
				onValueChange={onChange}
				value={settings.action}
			>
				<SelectTrigger
					aria-describedby={hintId}
					className="w-full sm:w-72"
					id={selectId}
				>
					<SelectValue>{optionLabel}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{UNRESPONSIVE_OPTIONS.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			<div className="grid gap-1 text-muted-foreground text-xs" id={hintId}>
				<p>{unresponsiveOption(settings.action).hint}</p>
				{settings.action === "off" ? null : (
					<p>{unresponsiveExplainer(settings)}</p>
				)}
				{note ? <p>{note}</p> : null}
			</div>
		</div>
	);
}

/**
 * Settings > Notifications line: what happens when a running server stops
 * answering (hung server detection). Saves on change. Hidden on control
 * planes without the route.
 */
export function UnresponsiveSetting() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const queryKey = panelKeys.unresponsive(server.id);
	const query = useQuery({
		queryFn: () => unresponsiveApi.get(server.id),
		queryKey,
		retry: false,
	});
	const save = useMutation({
		mutationFn: (action: UnresponsiveAction) =>
			unresponsiveApi.set(server.id, { action }),
		onError: (error) => toast.error(`Could not save: ${errorMessage(error)}`),
		onSuccess: (settings) => {
			queryClient.setQueryData(queryKey, settings);
			toast.success(`Saved: ${optionLabel(settings.action).toLowerCase()}`);
		},
	});
	const current = query.data?.action;
	const onChange = useCallback(
		(value: UnresponsiveAction | null) => {
			if (value && value !== current) {
				save.mutate(value);
			}
		},
		[current, save]
	);

	if (query.isError && isUnsupportedRoute(query.error)) {
		return null;
	}
	let body: React.ReactNode;
	if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load this setting: {errorMessage(query.error)}
			</p>
		);
	} else {
		body = (
			<SkeletonOf
				data={query.data}
				id="panel-unresponsive"
				label="Loading this setting"
				sample={SAMPLE_UNRESPONSIVE}
			>
				{(settings) => (
					<SettingBody
						onChange={onChange}
						saving={save.isPending}
						settings={settings}
					/>
				)}
			</SkeletonOf>
		);
	}
	return (
		<CardContent className="border-background border-t py-4">
			{body}
		</CardContent>
	);
}
