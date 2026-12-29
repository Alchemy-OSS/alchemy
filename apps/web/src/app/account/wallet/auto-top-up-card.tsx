"use client";

import type {
	AutoTopUpDto,
	CreditPackDto,
} from "@alchemy/shared/credits-top-up";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";

import { PackChoice } from "./pack-choice";
import {
	type AutoTopUpDraft,
	autoTopUpDraft,
	autoTopUpInput,
	autoTopUpStatus,
	consentText,
} from "./top-up-text";
import {
	useAutoTopUp,
	useCreditPacks,
	walletApi,
	walletQueryKeys,
} from "./wallet-api";

type Change = (change: Partial<AutoTopUpDraft>) => void;

/** What the top-up buys, when, and up to how much a month. */
function TopUpFields({
	draft,
	onChange,
	packs,
}: {
	draft: AutoTopUpDraft;
	onChange: Change;
	packs: readonly CreditPackDto[];
}) {
	const id = useId();
	const onPack = useCallback(
		(packId: string) => onChange({ packId }),
		[onChange]
	);
	const onThreshold = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ thresholdCredits: event.target.value }),
		[onChange]
	);
	const onCap = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ monthlyCapUsd: event.target.value }),
		[onChange]
	);
	const onConsent = useCallback(
		(consent: boolean) => onChange({ consent }),
		[onChange]
	);
	return (
		<>
			<div className="grid gap-2">
				<p className="font-medium">Add</p>
				<PackChoice
					label="Credits of one top-up"
					onChange={onPack}
					packs={packs}
					value={draft.packId}
				/>
			</div>
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="grid content-start gap-2">
					<Label htmlFor={`${id}-threshold`}>
						When the balance is below (credits)
					</Label>
					<Input
						id={`${id}-threshold`}
						inputMode="numeric"
						onChange={onThreshold}
						value={draft.thresholdCredits}
					/>
				</div>
				<div className="grid content-start gap-2">
					<Label htmlFor={`${id}-cap`}>Monthly limit (US$, before tax)</Label>
					<Input
						id={`${id}-cap`}
						inputMode="numeric"
						onChange={onCap}
						value={draft.monthlyCapUsd}
					/>
				</div>
			</div>
			<div className="flex items-start gap-2">
				<Checkbox
					checked={draft.consent}
					id={`${id}-consent`}
					onCheckedChange={onConsent}
				/>
				<Label className="font-normal leading-normal" htmlFor={`${id}-consent`}>
					{consentText(draft, packs)}
				</Label>
			</div>
		</>
	);
}

function AutoTopUpForm({
	packs,
	saved,
}: {
	packs: readonly CreditPackDto[];
	saved: AutoTopUpDto;
}) {
	const queryClient = useQueryClient();
	const switchId = useId();
	const [draft, setDraft] = useState(() => autoTopUpDraft(saved, packs));
	const [error, setError] = useState<string | null>(null);
	const onChange = useCallback<Change>((change) => {
		setError(null);
		setDraft((prev) => ({ ...prev, ...change }));
	}, []);
	const onEnabled = useCallback(
		(enabled: boolean) => onChange({ enabled }),
		[onChange]
	);
	const { isPending, mutate } = useMutation({
		mutationFn: walletApi.saveAutoTopUp,
		onError: (cause) => setError(errorMessage(cause)),
		onSuccess: (result) => {
			queryClient.setQueryData<AutoTopUpDto>(walletQueryKeys.autoTopUp, result);
			setDraft(autoTopUpDraft(result, packs));
			toast.success(
				result.enabled ? "Auto top-up is on" : "Auto top-up is off"
			);
		},
	});
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			const result = autoTopUpInput(draft, saved, packs);
			if (result.ok) {
				mutate(result.input);
			} else {
				setError(result.message);
			}
		},
		[draft, mutate, packs, saved]
	);
	return (
		<form className="grid gap-5" onSubmit={onSubmit}>
			<div className="flex items-center justify-between gap-4">
				<Label htmlFor={switchId}>Add credits automatically</Label>
				<Switch
					checked={draft.enabled}
					id={switchId}
					onCheckedChange={onEnabled}
				/>
			</div>
			<p className="text-muted-foreground">{autoTopUpStatus(saved)}</p>
			{draft.enabled ? (
				<TopUpFields draft={draft} onChange={onChange} packs={packs} />
			) : null}
			{error ? (
				<p className="text-destructive" role="alert">
					{error}
				</p>
			) : null}
			{draft.enabled || saved.enabled ? (
				<Button
					className="justify-self-start"
					disabled={isPending}
					type="submit"
				>
					{isPending ? <Loader2 className="animate-spin" /> : null}
					Save
				</Button>
			) : null}
		</form>
	);
}

/** Auto top-up settings; nothing where this site does not offer it. */
export function AutoTopUpCard() {
	const saved = useAutoTopUp().data;
	const packs = useCreditPacks().data?.packs ?? [];
	if (!saved?.available || packs.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Auto top-up</CardTitle>
				<CardDescription>
					Adds credits when your balance runs low, so nothing you pay with
					credits stops.
				</CardDescription>
			</CardHeader>
			<CardContent className="text-sm">
				<AutoTopUpForm packs={packs} saved={saved} />
			</CardContent>
		</Card>
	);
}
