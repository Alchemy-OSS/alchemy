"use client";

import {
	type SteamUpdatesDto,
	supportsSteamUpdates,
	type UpdateSteamSettingsInput,
} from "@alchemy/shared/steam-updates";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import {
	type ChangeEvent,
	useCallback,
	useEffect,
	useId,
	useState,
} from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	branchChanged,
	fileCheckText,
	pendingText,
	serverAsleep,
	steamUpdatesKey,
	switchBranchValue,
	updateNowMessage,
	updateScheduleText,
} from "@/lib/panel/steam-updates";

import { usePanel } from "../panel-context";
import { SAMPLE_STEAM_UPDATES } from "./skeleton-samples";

function SwitchRow({
	checked,
	disabled,
	hint,
	label,
	onChange,
}: {
	checked: boolean;
	disabled: boolean;
	hint: string;
	label: string;
	onChange: (checked: boolean) => void;
}) {
	const id = useId();
	return (
		<div className="flex items-start gap-3">
			<Switch
				checked={checked}
				disabled={disabled}
				id={id}
				onCheckedChange={onChange}
			/>
			<Label className="grid gap-0.5" htmlFor={id}>
				<span>{label}</span>
				<span className="font-normal text-muted-foreground text-xs">
					{hint}
				</span>
			</Label>
		</div>
	);
}

function BranchNameField({
	disabled,
	onChange,
	publicName,
	value,
}: {
	disabled: boolean;
	onChange: (value: string) => void;
	publicName: string;
	value: string;
}) {
	const id = useId();
	const handleChange = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
		[onChange]
	);
	return (
		<div className="grid gap-1.5">
			<Label htmlFor={id}>Beta branch</Label>
			<Input
				autoComplete="off"
				disabled={disabled}
				id={id}
				maxLength={64}
				onChange={handleChange}
				placeholder={publicName}
				spellCheck={false}
				value={value}
			/>
			<p className="text-muted-foreground text-xs">
				Leave empty for the normal version. A beta can break mods and saved
				games, so take a backup first. Changes apply the next time the game
				starts.
			</p>
		</div>
	);
}

function SteamUpdatesForm({ dto }: { dto: SteamUpdatesDto }) {
	const { server, can } = usePanel();
	const queryClient = useQueryClient();
	const [branch, setBranch] = useState(dto.settings.branch);
	const asleep = serverAsleep(server);
	const onSaved = useCallback(
		(next: SteamUpdatesDto) => {
			queryClient.setQueryData(steamUpdatesKey(server.id), next);
			toast.success("Game update settings saved");
		},
		[queryClient, server.id]
	);
	const change = useMutation({
		mutationFn: (input: UpdateSteamSettingsInput) =>
			api.steamUpdates.change(server.id, input),
		onError: (error) => toast.error(`Could not save: ${errorMessage(error)}`),
		onSuccess: onSaved,
	});
	const updateNow = useMutation({
		mutationFn: () => api.steamUpdates.updateNow(server.id),
		onError: (error) =>
			toast.error(`Could not start the update: ${errorMessage(error)}`),
		onSuccess: (result) => {
			toast.success(updateNowMessage(result, asleep));
			queryClient.invalidateQueries({ queryKey: steamUpdatesKey(server.id) });
		},
	});
	const busy = change.isPending || updateNow.isPending;
	const onAutoUpdate = useCallback(
		(autoUpdate: boolean) => change.mutate({ autoUpdate }),
		[change]
	);
	const onSwitchBranch = useCallback(
		(on: boolean) => {
			if (dto.beta?.kind === "switch") {
				change.mutate({ branch: switchBranchValue(dto.beta, on) });
			}
		},
		[change, dto.beta]
	);
	const onSaveBranch = useCallback(
		() => change.mutate({ branch: branch.trim() }),
		[branch, change]
	);
	const onUpdateNow = useCallback(() => updateNow.mutate(), [updateNow]);
	return (
		<>
			<CardContent className="grid gap-4 py-4">
				<p className="text-muted-foreground text-sm">{fileCheckText(dto)}</p>
				{dto.updatePending ? (
					<p className="font-medium text-sm">{pendingText(asleep)}</p>
				) : null}
				{dto.autoUpdateSwitch ? (
					<SwitchRow
						checked={dto.settings.autoUpdate}
						disabled={busy}
						hint="Starting and waking take longer while an update downloads. When this is off, the game only updates when you press Update now."
						label="Update when the server starts"
						onChange={onAutoUpdate}
					/>
				) : null}
				{dto.beta?.kind === "switch" ? (
					<SwitchRow
						checked={dto.settings.branch === dto.beta.branch}
						disabled={busy}
						hint="Test versions can break mods and saved games, so take a backup first. Applies the next time the game starts."
						label={`Use the "${dto.beta.branch}" test version`}
						onChange={onSwitchBranch}
					/>
				) : null}
				{dto.beta?.kind === "name" ? (
					<BranchNameField
						disabled={busy}
						onChange={setBranch}
						publicName={dto.beta.publicName}
						value={branch}
					/>
				) : null}
			</CardContent>
			<CardFooter className="flex flex-wrap justify-end gap-2">
				{dto.beta?.kind === "name" ? (
					<Button
						disabled={busy || !branchChanged(dto.settings.branch, branch)}
						onClick={onSaveBranch}
						variant="outline"
					>
						{change.isPending ? <Loader2 className="animate-spin" /> : null}
						Save branch
					</Button>
				) : null}
				{can("power") ? (
					<Button disabled={busy} onClick={onUpdateNow}>
						{updateNow.isPending ? (
							<Loader2 className="animate-spin" />
						) : (
							<RefreshCw />
						)}
						Update now
					</Button>
				) : null}
			</CardFooter>
		</>
	);
}

/**
 * Steam game updates (parity gap 23): "Update now", the update on start
 * switch and a beta branch, each shown only when the game's server
 * software supports it. Hidden for other games and on older APIs.
 */
export function SteamUpdatesCard() {
	const { server, game } = usePanel();
	const supported = supportsSteamUpdates(game.id);
	const queryClient = useQueryClient();
	const query = useQuery({
		enabled: supported,
		queryFn: () => api.steamUpdates.get(server.id),
		queryKey: steamUpdatesKey(server.id),
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status < 500) && count < 2,
	});
	// A pending update clears once the game is running again.
	useEffect(() => {
		if (supported && server.powerState === "running") {
			queryClient.invalidateQueries({ queryKey: steamUpdatesKey(server.id) });
		}
	}, [queryClient, server.id, server.powerState, supported]);
	if (!supported || query.isError) {
		return null;
	}
	return (
		<SkeletonOf
			data={query.data}
			id="panel-steam-updates"
			label="Loading game update settings"
			sample={SAMPLE_STEAM_UPDATES}
		>
			{(dto) => (
				<Card>
					<CardHeader>
						<CardTitle>Game updates</CardTitle>
						<CardDescription>{updateScheduleText(dto)}</CardDescription>
					</CardHeader>
					<SteamUpdatesForm dto={dto} key={dto.settings.branch} />
				</Card>
			)}
		</SkeletonOf>
	);
}
