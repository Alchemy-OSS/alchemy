import type {
	InstallDatapackInput,
	InstalledDatapack,
} from "@alchemy/shared/datapacks";

import { queryKeys } from "@/lib/query-keys";

/** Datapacks section of the Mods tab (parity gap 21). */

/** Query keys under the server key (a server invalidation clears them too). */
export const datapackKeys = {
	list: (id: string) => [...queryKeys.server(id), "datapacks"] as const,
	search: (
		id: string,
		query: { offset: number; query: string; sort: string }
	) => [...queryKeys.server(id), "datapacks", "search", query] as const,
	versions: (id: string, projectId: string) =>
		[...queryKeys.server(id), "datapacks", "versions", projectId] as const,
};

const ZIP_SUFFIX = /\.zip$/i;

/** Display name: the Modrinth title, else the file name without `.zip`. */
export function datapackTitle(
	pack: Pick<InstalledDatapack, "fileName" | "modrinth">
): string {
	return pack.modrinth?.title ?? pack.fileName.replace(ZIP_SUFFIX, "");
}

/** The installed datapack that came from this Modrinth project, if any. */
export function installedFromProject(
	installed: readonly InstalledDatapack[],
	projectId: string
): InstalledDatapack | null {
	return (
		installed.find((pack) => pack.modrinth?.projectId === projectId) ?? null
	);
}

/**
 * Install input for a project. When a version of the project is already
 * installed, the new file replaces it, so the world never loads two
 * versions of the same datapack.
 */
export function datapackInstallInput(
	installed: readonly InstalledDatapack[],
	projectId: string,
	versionId?: string
): InstallDatapackInput {
	const current = installedFromProject(installed, projectId);
	return {
		projectId,
		...(current ? { replaces: current.fileName } : {}),
		...(versionId ? { versionId } : {}),
	};
}

/** Installed Modrinth version ids (marks "Installed" in the versions list). */
export function installedVersionIds(
	installed: readonly InstalledDatapack[]
): Set<string> {
	return new Set(
		installed.flatMap((pack) =>
			pack.modrinth ? [pack.modrinth.versionId] : []
		)
	);
}

/**
 * What the versions dialog says: the server lists only versions for its
 * Minecraft version when that is a fixed release, else every version.
 */
export function datapackVersionsCopy(
	gameVersion: string | null,
	title: string
): { description: string; empty: string } {
	const replaces = "Installing one replaces the version already in the world.";
	if (gameVersion) {
		return {
			description: `Only versions for Minecraft ${gameVersion} are listed. ${replaces}`,
			empty: `${title} has no datapack for Minecraft ${gameVersion}.`,
		};
	}
	return {
		description: `Versions for every Minecraft version are listed, because this server's version is not a fixed release. ${replaces}`,
		empty: `${title} has no datapack versions.`,
	};
}
