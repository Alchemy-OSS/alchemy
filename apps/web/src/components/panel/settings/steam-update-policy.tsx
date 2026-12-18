"use client";

import type { SteamUpdatesDto } from "@alchemy/shared/steam-updates";
import { Button } from "@alchemy/ui/components/button";
import { CardContent } from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Loader2 } from "lucide-react";
import {
	type ChangeEvent,
	type ReactNode,
	useCallback,
	useId,
	useMemo,
	useState,
} from "react";

import {
	checkPolicyDraft,
	MAX_BACK_IN_MINUTES,
	MAX_DELAY_MINUTES,
	MAX_WARN_MESSAGE,
	MAX_WARNINGS,
	POLICY_OPTIONS,
	type PolicyDraft,
	type PolicyField,
	parseMinutes,
	parseWarnMinutes,
	policyDraft,
	policyHint,
	policyLabel,
	policyWarns,
	type SteamPolicyPatch,
	type SteamUpdatePolicy,
	WARN_MINUTES_MAX,
	WARN_MINUTES_MIN,
	warnPreview,
} from "@/lib/panel/steam-updates";

/**
 * The update policy part of the Game updates card (#93): when a new game
 * version found by the update check is installed, and what players see in
 * game before the restart.
 */

function Field({
	children,
	error,
	hint,
	id,
	label,
}: {
	children: ReactNode;
	error?: string;
	hint?: ReactNode;
	id: string;
	label: string;
}) {
	return (
		<div className="grid gap-1.5">
			<Label htmlFor={id}>{label}</Label>
			{children}
			{error ? (
				<p className="text-destructive text-xs" id={`${id}-hint`}>
					{error}
				</p>
			) : null}
			{hint && !error ? (
				<p className="text-muted-foreground text-xs" id={`${id}-hint`}>
					{hint}
				</p>
			) : null}
		</div>
	);
}

type SetField = (field: PolicyField, value: string) => void;

function MinutesInput({
	disabled,
	error,
	field,
	id,
	max,
	onChange,
	placeholder,
	value,
}: {
	disabled: boolean;
	error?: string;
	field: PolicyField;
	id: string;
	max: number;
	onChange: SetField;
	placeholder?: string;
	value: string;
}) {
	const handleChange = useCallback(
		(event: ChangeEvent<HTMLInputElement>) =>
			onChange(field, event.target.value),
		[field, onChange]
	);
	return (
		<Input
			aria-describedby={`${id}-hint`}
			aria-invalid={Boolean(error)}
			className="w-28"
			disabled={disabled}
			id={id}
			inputMode="numeric"
			max={max}
			min={1}
			onChange={handleChange}
			placeholder={placeholder}
			type="number"
			value={value}
		/>
	);
}

function WarningsFields({
	disabled,
	draft,
	errors,
	onChange,
}: {
	disabled: boolean;
	draft: PolicyDraft;
	errors: Partial<Record<PolicyField, string>>;
	onChange: SetField;
}) {
	const minutesId = useId();
	const messageId = useId();
	const backInId = useId();
	const onMinutes = useCallback(
		(event: ChangeEvent<HTMLInputElement>) =>
			onChange("warnAt", event.target.value),
		[onChange]
	);
	const onMessage = useCallback(
		(event: ChangeEvent<HTMLInputElement>) =>
			onChange("message", event.target.value),
		[onChange]
	);
	const parsed = parseWarnMinutes(draft.warnAt);
	const preview = warnPreview(
		draft.message.trim(),
		parsed.ok ? parsed.minutes : [],
		parseMinutes(draft.backIn, 1, MAX_BACK_IN_MINUTES)
	);
	return (
		<fieldset className="grid min-w-0 gap-3">
			<legend className="mb-1.5 font-medium text-sm">In-game warnings</legend>
			<Field
				error={errors.warnAt}
				hint={`Up to ${MAX_WARNINGS}, from ${WARN_MINUTES_MIN} to ${WARN_MINUTES_MAX}, separated by commas. Leave empty for no warnings.`}
				id={minutesId}
				label="Minutes before the restart"
			>
				<Input
					aria-describedby={`${minutesId}-hint`}
					aria-invalid={Boolean(errors.warnAt)}
					autoComplete="off"
					className="sm:w-48"
					disabled={disabled}
					id={minutesId}
					onChange={onMinutes}
					placeholder="10, 5, 1"
					value={draft.warnAt}
				/>
			</Field>
			<Field
				error={errors.message}
				hint={
					<>
						<code className="font-mono">{"{minutes}"}</code> becomes the minutes
						left.
					</>
				}
				id={messageId}
				label="Message"
			>
				<Input
					aria-describedby={`${messageId}-hint`}
					aria-invalid={Boolean(errors.message)}
					autoComplete="off"
					disabled={disabled}
					id={messageId}
					maxLength={MAX_WARN_MESSAGE}
					onChange={onMessage}
					value={draft.message}
				/>
			</Field>
			<Field
				error={errors.backIn}
				hint="Optional. Added to the last warning."
				id={backInId}
				label="Back in about (minutes)"
			>
				<MinutesInput
					disabled={disabled}
					error={errors.backIn}
					field="backIn"
					id={backInId}
					max={MAX_BACK_IN_MINUTES}
					onChange={onChange}
					placeholder="Off"
					value={draft.backIn}
				/>
			</Field>
			<div className="grid gap-1 rounded-md bg-muted px-3 py-2">
				<p className="text-muted-foreground text-xs">Players see</p>
				{preview.length > 0 ? (
					<ul className="grid gap-0.5 text-sm">
						{preview.map((line) => (
							<li className="break-words" key={line.minutes}>
								{line.text}
							</li>
						))}
					</ul>
				) : (
					<p className="text-sm">No warnings before the restart.</p>
				)}
			</div>
		</fieldset>
	);
}

/**
 * Policy picker, its delay and the warnings, saved together with one
 * button through the card's settings change.
 */
export function UpdatePolicySection({
	disabled,
	onSave,
	saving,
	settings,
}: {
	disabled: boolean;
	onSave: (patch: SteamPolicyPatch) => void;
	saving: boolean;
	settings: SteamUpdatesDto["settings"];
}) {
	const selectId = useId();
	const delayId = useId();
	const [draft, setDraft] = useState(() => policyDraft(settings));
	const check = useMemo(
		() => checkPolicyDraft(draft, settings),
		[draft, settings]
	);
	const setField = useCallback<SetField>(
		(field, value) => setDraft((current) => ({ ...current, [field]: value })),
		[]
	);
	const onPolicy = useCallback((value: SteamUpdatePolicy | null) => {
		if (value) {
			setDraft((current) => ({ ...current, policy: value }));
		}
	}, []);
	const delay = parseMinutes(draft.delay, 1, MAX_DELAY_MINUTES);
	const label = useCallback(
		(value: SteamUpdatePolicy) => policyLabel(value, delay),
		[delay]
	);
	const invalid = Object.keys(check.errors).length > 0;
	const changed = Object.keys(check.patch).length > 0;
	const onSubmit = useCallback(() => onSave(check.patch), [check, onSave]);
	return (
		<CardContent className="grid gap-4 border-background border-t py-4">
			<div className="grid gap-1.5">
				<Label htmlFor={selectId}>When a new version is out</Label>
				<Select
					disabled={disabled}
					onValueChange={onPolicy}
					value={draft.policy}
				>
					<SelectTrigger
						aria-describedby={`${selectId}-hint`}
						className="w-full sm:w-96"
						id={selectId}
					>
						<SelectValue>{label}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{POLICY_OPTIONS.map((option) => (
							<SelectItem key={option} value={option}>
								{label(option)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<p className="text-muted-foreground text-xs" id={`${selectId}-hint`}>
					{policyHint(draft.policy)}
				</p>
			</div>
			{draft.policy === "empty_or_delay" ? (
				<Field
					error={check.errors.delay}
					hint={`At most ${MAX_DELAY_MINUTES} minutes after the update is found.`}
					id={delayId}
					label="Update at the latest after (minutes)"
				>
					<MinutesInput
						disabled={disabled}
						error={check.errors.delay}
						field="delay"
						id={delayId}
						max={MAX_DELAY_MINUTES}
						onChange={setField}
						value={draft.delay}
					/>
				</Field>
			) : null}
			{policyWarns(draft.policy) ? (
				<WarningsFields
					disabled={disabled}
					draft={draft}
					errors={check.errors}
					onChange={setField}
				/>
			) : null}
			<div className="flex justify-end">
				<Button
					disabled={disabled || invalid || !changed}
					onClick={onSubmit}
					variant="outline"
				>
					{saving ? <Loader2 className="animate-spin" /> : null}
					Save update policy
				</Button>
			</div>
		</CardContent>
	);
}
