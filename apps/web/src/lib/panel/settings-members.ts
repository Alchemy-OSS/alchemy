import {
	type CreateInviteResponse,
	type GrantablePermission,
	grantablePermissionsFor,
	IMPLIED_PERMISSIONS,
	normalizePermissions,
	type Permission,
	type ServerAccess,
} from "@alchemy/shared/permissions";

import { INVITE_PRESETS, matchingPreset } from "./access";
import { joinWords } from "./settings-drafts";

/**
 * Members card: the role name of a set of permissions and one plain
 * sentence that says what a member can do.
 */

/** Name shown when the permissions match none of the presets. */
export const CUSTOM_ROLE = "Custom";

function grantable(permissions: readonly Permission[]): GrantablePermission[] {
	return normalizePermissions(permissions);
}

/** "Owner", the matching preset ("Viewer", "Operator", "Admin") or "Custom". */
export function roleLabel(
	role: "owner" | "member",
	permissions: readonly Permission[]
): string {
	if (role === "owner") {
		return "Owner";
	}
	return matchingPreset(grantable(permissions))?.label ?? CUSTOM_ROLE;
}

/** What each permission lets someone do, to follow "Can …". */
const CAN: Record<GrantablePermission, string> = {
	backups: "manage backups",
	"console.read": "view the console",
	"console.write": "run commands",
	"files.read": "view files",
	"files.write": "change files",
	members: "manage members",
	mods: "manage mods",
	players: "manage players",
	power: "start and stop the server",
	schedules: "manage schedules",
	settings: "change settings",
};

/**
 * One sentence for a member's permissions. A permission that another one
 * already covers is left out: "change files" says enough without "view
 * files" next to it.
 */
export function permissionSummary(
	role: "owner" | "member",
	permissions: readonly Permission[]
): string {
	if (role === "owner") {
		return "Can do everything, including billing and deleting the server.";
	}
	const granted = grantable(permissions);
	if (granted.length === 0) {
		return "Has no permissions yet.";
	}
	if (matchingPreset(granted)?.label === "Admin") {
		return "Can do everything except billing and deleting the server.";
	}
	const covered = new Set<GrantablePermission>();
	for (const permission of granted) {
		// Only the direct pair reads as one thing: commands show the console,
		// changing files shows them. Mods or players do not replace either.
		if (permission === "console.write" || permission === "files.write") {
			for (const implied of IMPLIED_PERMISSIONS[permission] ?? []) {
				covered.add(implied);
			}
		}
	}
	const phrases = granted
		.filter((permission) => !covered.has(permission))
		.map((permission) => CAN[permission]);
	return `Can ${joinWords(phrases)}.`;
}

/** Role choices of the invite form, in order, with "Custom" last. */
export function roleChoices(): string[] {
	return [...INVITE_PRESETS.map((preset) => preset.label), CUSTOM_ROLE];
}

/** Permissions of a role choice; null for "Custom" (the user picks them). */
export function permissionsForRole(
	label: string
): GrantablePermission[] | null {
	const preset = INVITE_PRESETS.find((item) => item.label === label);
	return preset ? [...preset.permissions] : null;
}

/**
 * What the caller may hand out: the API says it; an API from before it did
 * is answered from the caller's own access.
 */
export function grantableOn(
	response:
		| { grantable?: readonly GrantablePermission[] | undefined }
		| undefined,
	access: ServerAccess
): readonly GrantablePermission[] {
	return response?.grantable ?? grantablePermissionsFor(access);
}

/**
 * Whether the caller may change or remove this member, or revoke this
 * invite. Nobody manages the owner; an API that does not say so yet only
 * answers the owner, who may manage everyone else.
 */
export function mayManage(entry: {
	manageable?: boolean | undefined;
	role?: "owner" | "member" | undefined;
}): boolean {
	return entry.role !== "owner" && entry.manageable !== false;
}

/** An invite this card created, and when (`Date.now()`). */
export interface CreatedInvite {
	at: number;
	result: CreateInviteResponse;
}

/** What to say about a new invite: who still has to get the link, and how. */
export function inviteCreatedText({
	emailed,
	invite,
}: CreateInviteResponse): string {
	if (emailed) {
		return `Invitation emailed to ${invite.email}`;
	}
	return emailed === false
		? `Invitation created for ${invite.email}. No email was sent, so share the link yourself`
		: `Invitation created for ${invite.email}`;
}

/**
 * Whether the link of a new invite still works, as far as the list knows: a
 * list read after the invite was created no longer has it as pending once
 * it was used, revoked or replaced. An older list says nothing about it.
 */
export function inviteLinkOpen(
	created: CreatedInvite,
	invites: readonly { id: string; status: string }[] | undefined,
	listReadAt: number
): boolean {
	if (!invites || listReadAt <= created.at) {
		return true;
	}
	return invites.some(
		({ id, status }) => id === created.result.invite.id && status === "pending"
	);
}

/** Seats in use: members besides the owner plus invites still open. */
export function seatsUsed(
	members: readonly { role: "owner" | "member" }[],
	invites: readonly { status: string }[]
): number {
	return (
		members.filter((member) => member.role === "member").length +
		invites.filter((invite) => invite.status === "pending").length
	);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Why an invite cannot be sent yet, in words for under the field; null when fine. */
export function inviteEmailError(
	email: string,
	taken: readonly string[]
): string | null {
	const value = email.trim().toLowerCase();
	if (!value) {
		return null;
	}
	if (!EMAIL.test(value)) {
		return "Enter a full email address";
	}
	if (taken.some((other) => other.toLowerCase() === value)) {
		return "This person already has access";
	}
	return null;
}

export function isValidInviteEmail(email: string): boolean {
	return EMAIL.test(email.trim());
}
