"use client";

import type {
	ConfigField,
	ConfigFormSchema,
} from "@alchemy/shared/config-forms/types";
import {
	matchChoice,
	toggleState,
	toggleValue,
} from "@alchemy/shared/config-forms/values";
import type { GameDefinition } from "@alchemy/shared/games";
import { Badge } from "@alchemy/ui/components/badge";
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
import { cn } from "@alchemy/ui/lib/utils";
import { Eye, EyeOff, Lock, RotateCcw } from "lucide-react";
import { memo, useCallback, useId, useState } from "react";

import { GuardedLink } from "../navigation-guard";
import { defaultValueFor, type FormRow } from "./form-model";

/** DOM id of a row, used to scroll to the first problem on save. */
export function rowDomId(key: string): string {
	return `config-row-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

function SecretInput({
	id,
	value,
	disabled,
	invalid,
	onChange,
}: {
	id: string;
	value: string;
	disabled: boolean;
	invalid: boolean;
	onChange: (value: string) => void;
}) {
	const [reveal, setReveal] = useState(false);
	const toggle = useCallback(() => setReveal((r) => !r), []);
	const handleChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(event.target.value),
		[onChange]
	);
	return (
		<div className="relative">
			<Input
				aria-invalid={invalid}
				autoComplete="new-password"
				className="pr-9 font-mono"
				disabled={disabled}
				id={id}
				onChange={handleChange}
				placeholder="Not set"
				spellCheck={false}
				type={reveal ? "text" : "password"}
				value={value}
			/>
			<Button
				aria-label={reveal ? "Hide password" : "Show password"}
				className="absolute top-1/2 right-1 -translate-y-1/2"
				onClick={toggle}
				size="icon-xs"
				type="button"
				variant="ghost"
			>
				{reveal ? <EyeOff /> : <Eye />}
			</Button>
		</div>
	);
}

function rangeText(field: ConfigField): string | null {
	if (field.type !== "number") {
		return null;
	}
	if (field.min !== undefined && field.max !== undefined) {
		return `${field.min.toLocaleString()} to ${field.max.toLocaleString()}`;
	}
	if (field.min !== undefined) {
		return `${field.min.toLocaleString()} or more`;
	}
	if (field.max !== undefined) {
		return `${field.max.toLocaleString()} or less`;
	}
	return null;
}

/** Human text for a default value, for the reset button. */
function defaultText(field: ConfigField): string {
	if (field.type === "toggle") {
		return toggleState(field.default) ? "on" : "off";
	}
	if (field.type === "choice") {
		return matchChoice(field, field.default)?.label ?? field.default;
	}
	return field.default === "" ? "empty" : field.default;
}

function variableLabel(game: GameDefinition, variable: string): string {
	return game.variables.find((v) => v.key === variable)?.label ?? variable;
}

/** Why a field can't be edited here, or a note about where else it is set. */
function ManagedNote({
	field,
	game,
	basePath,
}: {
	field: ConfigField;
	game: GameDefinition;
	basePath: string;
}) {
	const managed = field.managedBy;
	if (!managed) {
		return null;
	}
	let text: string;
	let link: { href: string; label: string } | null = null;
	switch (managed.kind) {
		case "variable":
			if (managed.variable) {
				text = `Set by "${variableLabel(game, managed.variable)}" on the Settings tab. The server writes it here each time it starts.`;
				link = { href: `${basePath}/settings`, label: "Open Settings" };
			} else {
				text = "The server sets this itself each time it starts.";
			}
			break;
		case "worlds":
			text = "Choose the active world on the Worlds tab.";
			link = { href: `${basePath}/worlds`, label: "Open Worlds" };
			break;
		case "network":
			text =
				"Alchemy sets this so players can reach your server. Changing it would cut them off.";
			break;
		default:
			text = `Also set by "${variableLabel(game, managed.variable)}" on the Settings tab. Keep both the same.`;
			link = { href: `${basePath}/settings`, label: "Open Settings" };
	}
	return (
		<p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
			{managed.kind === "startup-also" ? null : <Lock className="size-3" />}
			<span>{text}</span>
			{link ? (
				<GuardedLink
					className="font-medium text-foreground underline underline-offset-2"
					href={link.href}
				>
					{link.label}
				</GuardedLink>
			) : null}
		</p>
	);
}

/** Field types the value control is built from (unknown keys are plain text). */
function FieldControl({
	id,
	row,
	schema,
	disabled,
	onChange,
}: {
	id: string;
	row: FormRow;
	schema: ConfigFormSchema;
	disabled: boolean;
	onChange: (value: string) => void;
}) {
	const { field, current } = row;
	const invalid = row.error !== null;
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(event.target.value),
		[onChange]
	);
	const onSwitch = useCallback(
		(checked: boolean) => onChange(toggleValue(checked, current, schema)),
		[current, onChange, schema]
	);
	const onSelect = useCallback(
		(next: string | null) => {
			if (next !== null) {
				onChange(next);
			}
		},
		[onChange]
	);

	if (row.secret) {
		return (
			<SecretInput
				disabled={disabled}
				id={id}
				invalid={invalid}
				onChange={onChange}
				value={current}
			/>
		);
	}
	if (field?.type === "toggle") {
		const on = toggleState(current) === true;
		return (
			<div className="flex h-9 items-center gap-2">
				<Switch
					aria-invalid={invalid}
					checked={on}
					disabled={disabled}
					id={id}
					onCheckedChange={onSwitch}
				/>
				<span className="text-muted-foreground text-sm">
					{on ? "On" : "Off"}
				</span>
			</div>
		);
	}
	if (field?.type === "choice") {
		const match = matchChoice(field, current);
		const value = match?.value ?? current;
		return (
			<Select disabled={disabled} onValueChange={onSelect} value={value}>
				<SelectTrigger aria-invalid={invalid} className="w-full" id={id}>
					<SelectValue>
						{match?.label ?? `${current} (not a listed option)`}
					</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{match ? null : (
						<SelectItem
							value={current}
						>{`${current} (not a listed option)`}</SelectItem>
					)}
					{field.options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		);
	}
	let inputMode: "decimal" | "numeric" | undefined;
	if (field?.type === "number") {
		inputMode = field.integer === false ? "decimal" : "numeric";
	}
	return (
		<Input
			aria-invalid={invalid}
			className={cn(field === null && "font-mono")}
			disabled={disabled}
			id={id}
			inputMode={inputMode}
			onChange={onInput}
			placeholder={field?.default || undefined}
			spellCheck={false}
			value={current}
		/>
	);
}

/** One setting: label, raw key, control, help or error, changed marker and reset. */
export const ConfigFieldRow = memo(function ConfigFieldRowInner({
	row,
	schema,
	game,
	basePath,
	readOnly,
	onChange,
}: {
	row: FormRow;
	schema: ConfigFormSchema;
	game: GameDefinition;
	basePath: string;
	readOnly: boolean;
	onChange: (key: string, value: string) => void;
}) {
	const id = useId();
	const { field } = row;
	const managed = field?.managedBy;
	const locked = managed !== undefined && managed.kind !== "startup-also";
	const disabled = readOnly || locked;
	const set = useCallback(
		(value: string) => onChange(row.key, value),
		[onChange, row.key]
	);
	const reset = useCallback(() => {
		if (field) {
			onChange(row.key, defaultValueFor(schema, field, row.current));
		}
	}, [field, onChange, row.current, row.key, schema]);
	const range = field ? rangeText(field) : null;

	return (
		<div
			className={cn(
				"grid min-w-0 content-start gap-1.5 rounded-md border border-transparent p-3",
				row.changed && "border-l-2 border-l-primary bg-muted/40",
				row.error && "border-destructive/50"
			)}
			id={rowDomId(row.key)}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<Label className="min-w-0" htmlFor={id}>
					{row.label}
				</Label>
				{field ? (
					<code className="break-all font-mono text-[11px] text-muted-foreground">
						{row.key}
					</code>
				) : null}
				{row.changed ? <Badge variant="secondary">Changed</Badge> : null}
				{field && !row.isDefault && !disabled ? (
					<Button
						aria-label={`Reset ${row.label} to default (${defaultText(field)})`}
						className="ml-auto"
						onClick={reset}
						size="xs"
						title={`Reset to default (${defaultText(field)})`}
						type="button"
						variant="ghost"
					>
						<RotateCcw /> <span className="hidden sm:inline">Default</span>
					</Button>
				) : null}
			</div>
			<FieldControl
				disabled={disabled}
				id={id}
				onChange={set}
				row={row}
				schema={schema}
			/>
			{row.error ? (
				<p className="text-destructive text-xs" role="alert">
					{row.error}
				</p>
			) : null}
			{!row.error && field ? (
				<p className="text-muted-foreground text-xs">
					{field.help}
					{range ? <span className="whitespace-nowrap"> ({range})</span> : null}
				</p>
			) : null}
			{field ? (
				<ManagedNote basePath={basePath} field={field} game={game} />
			) : null}
		</div>
	);
});
