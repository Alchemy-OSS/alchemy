import type { GameDefinition } from "@alchemy/shared/games";
import {
	GRANTABLE_PERMISSIONS,
	type GrantablePermission,
	hasPermission,
	IMPLIED_PERMISSIONS,
	normalizePermissions,
	type Permission,
	type ServerAccess,
} from "@alchemy/shared/permissions";
import { gameHasPlayerList } from "@alchemy/shared/players";
import { supportsWorlds } from "@alchemy/shared/worlds";

import { supportsMods } from "./mods";

/**
 * UI helpers for sub-user permissions (F5). These only decide what to show;
 * the control plane enforces every permission itself.
 */

/** Panel tab segment → permission needed to see it ("" = Overview). */
export const TAB_PERMISSIONS: Record<string, Permission | null> = {
	"": null,
	activity: null,
	assistant: null,
	backups: "backups",
	console: "console.read",
	files: "files.read",
	mods: "mods",
	players: "players",
	schedules: "schedules",
	// Visible to every member: it holds "Leave server"; the cards are gated.
	settings: null,
	worlds: "files.read",
};

export function canSeeTab(access: ServerAccess, segment: string): boolean {
	const required = TAB_PERMISSIONS[segment];
	return required ? hasPermission(access, required) : true;
}

/**
 * Whether the game has the content behind a tab: Mods only for games with
 * mod or Workshop support, Worlds only for games with world management,
 * Players only for games with a player list. Every other tab exists for
 * every game.
 */
export function gameHasTab(game: GameDefinition, segment: string): boolean {
	switch (segment) {
		case "mods":
			return supportsMods(game);
		case "players":
			return gameHasPlayerList(game.id);
		case "worlds":
			return supportsWorlds(game.id);
		default:
			return true;
	}
}

/** Whether the panel offers a tab: the visitor may open it and the game has it. */
export function showsTab(
	access: ServerAccess,
	game: GameDefinition,
	segment: string
): boolean {
	return canSeeTab(access, segment) && gameHasTab(game, segment);
}

/**
 * Whether a change of access lets an open panel read the console for the
 * first time. The earlier lines only come with a new connection (#263).
 */
export function gainsConsole(
	before: ServerAccess | null,
	after: ServerAccess
): boolean {
	return (
		before !== null &&
		!hasPermission(before, "console.read") &&
		hasPermission(after, "console.read")
	);
}

export interface InvitePreset {
	description: string;
	label: string;
	permissions: GrantablePermission[];
}

export const INVITE_PRESETS: readonly InvitePreset[] = [
	{
		description: "Can look at the console and files, but not change anything",
		label: "Viewer",
		permissions: normalizePermissions(["console.read", "files.read"]),
	},
	{
		description:
			"Viewer, plus run commands, start and stop, and manage players",
		label: "Operator",
		permissions: normalizePermissions([
			"console.read",
			"files.read",
			"console.write",
			"power",
			"players",
		]),
	},
	{
		description: "Everything except billing and deleting the server",
		label: "Admin",
		permissions: [...GRANTABLE_PERMISSIONS],
	},
];

/** The preset whose permission set equals `permissions`, if any. */
export function matchingPreset(
	permissions: readonly GrantablePermission[]
): InvitePreset | null {
	const normalized = normalizePermissions(permissions).join(",");
	return (
		INVITE_PRESETS.find(
			(preset) => preset.permissions.join(",") === normalized
		) ?? null
	);
}

/** Whether `permission`, with the ones it implies, may be handed out. */
export function isGrantable(
	permission: GrantablePermission,
	grantable: readonly GrantablePermission[]
): boolean {
	return normalizePermissions([permission]).every((needed) =>
		grantable.includes(needed)
	);
}

/** The presets someone who may hand out only `grantable` can offer. */
export function grantablePresets(
	grantable: readonly GrantablePermission[]
): InvitePreset[] {
	return INVITE_PRESETS.filter((preset) =>
		preset.permissions.every((permission) => grantable.includes(permission))
	);
}

/** `permissions` without the ones that may not be handed out. */
export function limitToGrantable(
	permissions: readonly GrantablePermission[],
	grantable: readonly GrantablePermission[]
): GrantablePermission[] {
	return normalizePermissions(
		permissions.filter((permission) => isGrantable(permission, grantable))
	);
}

export interface PermissionCheckState {
	checked: boolean;
	/** Checked because another selected permission implies it (not removable). */
	implied: boolean;
	permission: GrantablePermission;
}

/** Checkbox state for each grantable permission given a selection. */
export function permissionStates(
	selected: readonly GrantablePermission[]
): PermissionCheckState[] {
	const normalized = new Set(normalizePermissions(selected));
	const impliedSet = new Set<GrantablePermission>();
	for (const permission of normalized) {
		for (const implied of IMPLIED_PERMISSIONS[permission] ?? []) {
			impliedSet.add(implied);
		}
	}
	return GRANTABLE_PERMISSIONS.map((permission) => ({
		checked: normalized.has(permission),
		implied: impliedSet.has(permission),
		permission,
	}));
}

/** Toggle one permission, keeping the result normalized (implied ones included). */
export function togglePermission(
	selected: readonly GrantablePermission[],
	permission: GrantablePermission,
	checked: boolean
): GrantablePermission[] {
	const base = normalizePermissions(selected);
	if (checked) {
		return normalizePermissions([...base, permission]);
	}
	// Unchecking keeps whatever the remaining permissions still imply.
	return normalizePermissions(base.filter((p) => p !== permission));
}

/** Whether `next` differs from `current` as a set. */
export function permissionsChanged(
	current: readonly GrantablePermission[],
	next: readonly GrantablePermission[]
): boolean {
	return (
		normalizePermissions(current).join(",") !==
		normalizePermissions(next).join(",")
	);
}
