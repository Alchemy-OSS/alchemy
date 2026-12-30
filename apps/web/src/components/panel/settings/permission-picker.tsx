"use client";

import {
	GRANTABLE_PERMISSIONS,
	type GrantablePermission,
	PERMISSION_LABELS,
	type Permission,
} from "@alchemy/shared/permissions";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Label } from "@alchemy/ui/components/label";
import { cn } from "@alchemy/ui/lib/utils";
import { useCallback, useId } from "react";

import {
	grantablePresets,
	type InvitePreset,
	isGrantable,
	matchingPreset,
	type PermissionCheckState,
	permissionStates,
	togglePermission,
} from "@/lib/panel/access";

function PermissionCheckbox({
	state,
	disabled,
	onToggle,
}: {
	state: PermissionCheckState;
	disabled: boolean;
	onToggle: (permission: GrantablePermission, checked: boolean) => void;
}) {
	const id = useId();
	const { label, description } = PERMISSION_LABELS[state.permission];
	const onCheckedChange = useCallback(
		(checked: boolean) => onToggle(state.permission, checked),
		[onToggle, state.permission]
	);
	return (
		<div className="flex items-start gap-2">
			<Checkbox
				checked={state.checked}
				disabled={disabled || state.implied}
				id={id}
				onCheckedChange={onCheckedChange}
			/>
			<Label className="grid gap-0.5" htmlFor={id}>
				<span>
					{label}
					{state.implied ? (
						<span className="ml-1.5 font-normal text-[11px] text-muted-foreground">
							(included)
						</span>
					) : null}
				</span>
				<span className="font-normal text-muted-foreground text-xs">
					{description}
				</span>
			</Label>
		</div>
	);
}

function PresetButton({
	preset,
	active,
	disabled,
	onPick,
}: {
	preset: InvitePreset;
	active: boolean;
	disabled: boolean;
	onPick: (preset: InvitePreset) => void;
}) {
	const onClick = useCallback(() => onPick(preset), [onPick, preset]);
	return (
		<Button
			aria-pressed={active}
			disabled={disabled}
			onClick={onClick}
			size="sm"
			title={preset.description}
			type="button"
			variant={active ? "secondary" : "outline"}
		>
			{preset.label}
		</Button>
	);
}

/**
 * Preset buttons + one checkbox per grantable permission (implied ones
 * locked). `grantable`: what the caller may hand out; the rest is shown but
 * locked, and presets that need more are left out. Default: everything.
 */
export function PermissionPicker({
	value,
	onChange,
	disabled = false,
	grantable = GRANTABLE_PERMISSIONS,
	className,
}: {
	value: GrantablePermission[];
	grantable?: readonly GrantablePermission[];
	onChange: (next: GrantablePermission[]) => void;
	disabled?: boolean;
	className?: string;
}) {
	const states = permissionStates(value);
	const preset = matchingPreset(value);
	const presets = grantablePresets(grantable);
	const limited = states.some(
		(state) => !isGrantable(state.permission, grantable)
	);
	const onToggle = useCallback(
		(permission: GrantablePermission, checked: boolean) =>
			onChange(togglePermission(value, permission, checked)),
		[onChange, value]
	);
	const onPick = useCallback(
		(next: InvitePreset) => onChange([...next.permissions]),
		[onChange]
	);
	return (
		<div className={cn("grid gap-4", className)}>
			{presets.length > 0 ? (
				<div className="flex flex-wrap items-center gap-1.5">
					<span className="mr-1 text-muted-foreground text-xs">Presets</span>
					{presets.map((item) => (
						<PresetButton
							active={preset?.label === item.label}
							disabled={disabled}
							key={item.label}
							onPick={onPick}
							preset={item}
						/>
					))}
				</div>
			) : null}
			<fieldset className="grid gap-3 sm:grid-cols-2">
				<legend className="sr-only">Permissions</legend>
				{states.map((state) => (
					<PermissionCheckbox
						disabled={disabled || !isGrantable(state.permission, grantable)}
						key={state.permission}
						onToggle={onToggle}
						state={state}
					/>
				))}
			</fieldset>
			{limited ? (
				<p className="text-muted-foreground text-xs">
					You can only give permissions that you have yourself.
				</p>
			) : null}
		</div>
	);
}

/** Read-only permission chips (member rows, invite preview). */
export function PermissionChips({
	permissions,
	className,
}: {
	permissions: readonly Permission[];
	className?: string;
}) {
	const preset = matchingPreset(
		permissions.filter(
			(p): p is GrantablePermission => p !== "billing" && p !== "delete"
		)
	);
	if (preset?.label === "Admin") {
		return (
			<div className={cn("flex flex-wrap gap-1", className)}>
				<Badge variant="secondary">Admin · all permissions</Badge>
			</div>
		);
	}
	return (
		<div className={cn("flex flex-wrap gap-1", className)}>
			{permissions.map((permission) => (
				<Badge key={permission} variant="outline">
					{PERMISSION_LABELS[permission].label}
				</Badge>
			))}
		</div>
	);
}
