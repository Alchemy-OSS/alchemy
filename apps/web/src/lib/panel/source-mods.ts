import type { GameDefinition } from "@alchemy/shared/games";
import {
	parseSteamId,
	SOURCE_ADMIN_ROLES,
	type SourceAdmin,
	type SourceAdminRole,
	sourceAdminProblem,
} from "@alchemy/shared/source-admins";
import {
	type ModFramework,
	type SourceCatalogItem,
	type SourceFrameworkPackage,
	type SourceModsResponse,
	sourceModTargetFor,
} from "@alchemy/shared/source-mods";

/** Mods tab helpers for the Source games (SourceMod, CounterStrikeSharp). */

/** Whether the game has a plugin framework the panel can install. */
export function supportsSourceMods(game: Pick<GameDefinition, "id">): boolean {
	return sourceModTargetFor(game.id) !== null;
}

export type FrameworkAction = "install" | "reinstall" | "update";

/** What the main button of the framework card does. */
export function frameworkAction(
	framework: NonNullable<SourceModsResponse["framework"]>
): FrameworkAction {
	if (!framework.installed) {
		return "install";
	}
	return framework.updateAvailable ? "update" : "reinstall";
}

/** Text of the framework card's main button. */
export function frameworkActionLabel(
	framework: NonNullable<SourceModsResponse["framework"]>
): string {
	switch (frameworkAction(framework)) {
		case "install":
			return `Install ${framework.name}`;
		case "update":
			return "Update";
		default:
			return "Reinstall";
	}
}

/** Version text of one package row. */
export function packageVersionLabel(pkg: SourceFrameworkPackage): string {
	if (!pkg.installed) {
		return "Not installed";
	}
	return pkg.version ?? "Installed by hand";
}

/** The newer build of a package the panel installed, or null. */
export function packageUpdate(pkg: SourceFrameworkPackage): string | null {
	return pkg.installed &&
		pkg.version !== null &&
		pkg.latestVersion !== null &&
		pkg.version !== pkg.latestVersion
		? pkg.latestVersion
		: null;
}

const SMX_SUFFIX = /\.smx$/i;

/** A plugin's name without the `.smx` ending. */
export function pluginTitle(name: string): string {
	return name.replace(SMX_SUFFIX, "");
}

export const CATALOG_KIND_LABELS: Record<SourceCatalogItem["kind"], string> = {
	configs: "Configs",
	extension: "Extension",
	library: "Library",
	plugin: "Plugin",
};

/** One sentence about the framework, shown under the card title. */
export function frameworkDescription(
	framework: ModFramework,
	gameName: string
): string {
	return framework === "sourcemod"
		? `The plugin framework for ${gameName}: admin commands, votes, bans and thousands of community plugins. It runs on Metamod:Source.`
		: `The plugin framework for ${gameName}. It runs C# plugins on Metamod:Source.`;
}

export const ADMIN_ROLE_OPTIONS: {
	description: string;
	label: string;
	value: SourceAdminRole;
}[] = [
	...(["root", "admin", "reserved"] as const).map((value) => ({
		description: SOURCE_ADMIN_ROLES[value].description,
		label: SOURCE_ADMIN_ROLES[value].label,
		value,
	})),
	{
		description: "Pick the flags yourself.",
		label: "Custom",
		value: "custom",
	},
];

export function adminRoleLabel(role: SourceAdminRole): string {
	return (
		ADMIN_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role
	);
}

/** A new admin with the immunity of its role. */
export function newAdmin(
	steamId64: string,
	name: string,
	role: SourceAdminRole
): SourceAdmin {
	return {
		flags: "",
		immunity: role === "custom" ? 0 : SOURCE_ADMIN_ROLES[role].immunity,
		name: name.trim().slice(0, 64),
		role,
		steamId64,
	};
}

/** `admin` with another role (and that role's immunity). */
export function withRole(
	admin: SourceAdmin,
	role: SourceAdminRole
): SourceAdmin {
	return {
		...admin,
		flags: role === "custom" ? admin.flags : "",
		immunity:
			role === "custom" ? admin.immunity : SOURCE_ADMIN_ROLES[role].immunity,
		role,
	};
}

/**
 * Why the text in the Steam ID box cannot be added, or null. An empty box
 * is not an error (nothing to add yet).
 */
export function steamIdInputError(
	input: string,
	admins: readonly Pick<SourceAdmin, "steamId64">[]
): string | null {
	if (input.trim() === "") {
		return null;
	}
	const steamId64 = parseSteamId(input);
	if (!steamId64) {
		return "Paste a SteamID64, a STEAM_0:1:23 or [U:1:23] id, or a steamcommunity.com/profiles link.";
	}
	return admins.some((admin) => admin.steamId64 === steamId64)
		? "That player is already on the list."
		: null;
}

/** The first problem that stops the list from being saved, or null. */
export function adminsProblem(
	admins: readonly SourceAdmin[],
	framework: ModFramework
): string | null {
	for (const admin of admins) {
		const problem = sourceAdminProblem(admin, framework);
		if (problem) {
			return `${admin.name || admin.steamId64}: ${problem}`;
		}
	}
	return null;
}

/** Whether two admin lists are the same, in order. */
export function sameAdmins(
	a: readonly SourceAdmin[],
	b: readonly SourceAdmin[]
): boolean {
	return (
		a.length === b.length &&
		a.every((admin, index) => {
			const other = b[index];
			return (
				other !== undefined &&
				admin.steamId64 === other.steamId64 &&
				admin.role === other.role &&
				admin.name === other.name &&
				admin.flags === other.flags &&
				admin.immunity === other.immunity
			);
		})
	);
}
