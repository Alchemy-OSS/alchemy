import type { GameDefinition, GameVariable } from "@alchemy/shared/games";
import type {
	InstalledMod,
	ModSearchHit,
	ModVersion,
	PluginSource,
	RequiredProject,
} from "@alchemy/shared/mods";
import { sourceModTargetFor } from "@alchemy/shared/source-mods";

/** Mods tab helpers (F4). */

const COMPACT = new Intl.NumberFormat("en", {
	maximumFractionDigits: 1,
	notation: "compact",
});

export function formatCount(value: number): string {
	return COMPACT.format(value);
}

const VERSION_TYPE_RANK: Record<ModVersion["versionType"], number> = {
	alpha: 2,
	beta: 1,
	release: 0,
};

/** Versions sorted like the server picks one: release > beta > alpha, then newest. */
export function sortVersions(versions: readonly ModVersion[]): ModVersion[] {
	return versions.toSorted((a, b) => {
		const rank =
			VERSION_TYPE_RANK[a.versionType] - VERSION_TYPE_RANK[b.versionType];
		if (rank !== 0) {
			return rank;
		}
		return b.datePublished.localeCompare(a.datePublished);
	});
}

/** The version the server would install when none is chosen. */
export function preferredVersion(
	versions: readonly ModVersion[]
): ModVersion | null {
	return sortVersions(versions)[0] ?? null;
}

/** Whether a newer compatible version than the installed one exists. */
export function updateAvailable(
	mod: Pick<InstalledMod, "modrinth">,
	versions: readonly ModVersion[] | undefined
): ModVersion | null {
	if (!(mod.modrinth && versions?.length)) {
		return null;
	}
	const best = preferredVersion(versions);
	return best && best.id !== mod.modrinth.versionId ? best : null;
}

/** Variables of a group ("workshop" / "modpack") for a game. */
export function groupVariables(
	game: GameDefinition,
	group: NonNullable<GameVariable["group"]>
): GameVariable[] {
	return game.variables.filter((variable) => variable.group === group);
}

/**
 * Whether the Mods tab has something for this game: Modrinth plugins and
 * modpacks (Minecraft Java), SourceMod or CounterStrikeSharp (TF2, Left 4
 * Dead 2, CS2) or Steam Workshop variables.
 */
export function supportsMods(game: GameDefinition): boolean {
	return (
		game.family === "minecraft-java" ||
		sourceModTargetFor(game.id) !== null ||
		groupVariables(game, "workshop").length > 0
	);
}

/** Variables shown in Settings (grouped ones live in the Mods tab). */
export function generalVariables(game: GameDefinition): GameVariable[] {
	return game.variables.filter((variable) => variable.group === undefined);
}

/**
 * Steam Workshop page of a game with Workshop variables, built from the
 * definition's Steam app id (TF2 440, CS2 730, Garry's Mod 4000, Project
 * Zomboid 108600). Null for games without Workshop support.
 */
export function workshopLink(game: GameDefinition): string | null {
	if (
		game.steamAppId === undefined ||
		groupVariables(game, "workshop").length === 0
	) {
		return null;
	}
	return `https://steamcommunity.com/app/${game.steamAppId}/workshop/`;
}

const WORKSHOP_DESCRIPTIONS: Partial<Record<GameDefinition["id"], string>> = {
	cs2: "Load a Workshop map or a whole collection on start. When set, the start map and map group in Settings are ignored.",
	gmod: "Load a Workshop collection on start. The server needs a Steam Web API key to download it.",
	tf2: "Workshop maps need a Steam Web API key. Then set the start map in Settings to workshop/<id>.",
};

/** Text under the Steam Workshop card title. */
export function workshopDescription(game: GameDefinition): string {
	return (
		WORKSHOP_DESCRIPTIONS[game.id] ??
		"Workshop items are downloaded when the server starts. Restart the server after a change."
	);
}

/** Effective value of a variable (override or catalog default). */
export function effectiveVariable(
	game: GameDefinition,
	overrides: Record<string, string>,
	key: string
): string | undefined {
	return overrides[key] ?? game.variables.find((v) => v.key === key)?.default;
}

// ---------------------------------------------------------------------------
// v4 F6: plugin sources (Modrinth, Hangar, Spiget)
// ---------------------------------------------------------------------------

export const PLUGIN_SOURCE_LABELS: Record<PluginSource, string> = {
	hangar: "Hangar",
	modrinth: "Modrinth",
	spiget: "Spigot",
};

export function hitSource(hit: Pick<ModSearchHit, "source">): PluginSource {
	return hit.source ?? "modrinth";
}

/** Project page on the source's website. */
export function projectPageUrl(
	hit: Pick<ModSearchHit, "projectId" | "slug" | "source">
): string {
	switch (hitSource(hit)) {
		case "hangar":
			return `https://hangar.papermc.io/${hit.projectId
				.split("/")
				.map(encodeURIComponent)
				.join("/")}`;
		case "spiget":
			return `https://www.spigotmc.org/resources/${encodeURIComponent(hit.projectId)}/`;
		default:
			return `https://modrinth.com/project/${encodeURIComponent(hit.slug)}`;
	}
}

/** `source:projectId` keys of installed jars (any source). */
export function installedProjectKeys(
	installed: readonly InstalledMod[]
): Set<string> {
	const keys = new Set<string>();
	for (const mod of installed) {
		if (mod.source) {
			keys.add(`${mod.source.kind}:${mod.source.projectId}`);
		}
		if (mod.modrinth) {
			keys.add(`modrinth:${mod.modrinth.projectId}`);
		}
	}
	return keys;
}

export function projectKey(
	hit: Pick<ModSearchHit, "projectId" | "source">
): string {
	return `${hitSource(hit)}:${hit.projectId}`;
}

/**
 * The jar an install of `hit` replaces when the server cannot know it: one
 * that was uploaded by hand and recognised on Modrinth. Jars the panel
 * installed are replaced by the server itself. With two jars of the project
 * it is not clear which one to replace: none.
 */
export function uploadedJarOf(
	installed: readonly InstalledMod[],
	hit: Pick<ModSearchHit, "projectId" | "source">
): string | undefined {
	if (hitSource(hit) !== "modrinth") {
		return;
	}
	const jars = installed.filter(
		(mod) => mod.modrinth?.projectId === hit.projectId
	);
	const [jar] = jars;
	return jars.length === 1 && jar && !jar.source ? jar.fileName : undefined;
}

/** The needed projects that are not on the server, each once. */
export function missingProjects(
	needed: readonly RequiredProject[],
	installed: readonly InstalledMod[]
): RequiredProject[] {
	const seen = installedProjectKeys(installed);
	return needed.filter((project) => {
		const key = projectKey(project);
		if (seen.has(key)) {
			return false;
		}
		seen.add(key);
		return true;
	});
}

/** Display title of an installed jar. */
export function installedTitle(mod: InstalledMod): string {
	return mod.source?.title ?? mod.modrinth?.title ?? mod.fileName;
}
