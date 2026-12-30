import type { ChangeVersionResponse } from "@alchemy/shared/versions";

import type { ModrinthClient } from "./modrinth";
import { modrinthModRecords } from "./mods";

const MAX_COMPAT_LOOKUPS = 25;

/**
 * Installed Modrinth mods whose version does not list the target game
 * version. All are looked up at once: one after another, a Modrinth that
 * does not answer would hold the version change for minutes (#292).
 */
export async function incompatibleModsFor(
	modrinth: Pick<ModrinthClient, "version">,
	serverId: string,
	target: string
): Promise<ChangeVersionResponse["incompatibleMods"]> {
	const records = await modrinthModRecords(serverId, MAX_COMPAT_LOOKUPS);
	const fits = await Promise.all(
		records.map((record) =>
			modrinth.version(record.versionId).then(
				(version) => version.gameVersions.includes(target),
				// Unknown upstream version: no warning.
				() => true
			)
		)
	);
	return records
		.filter((_, index) => !fits[index])
		.map((record) => ({
			fileName: record.path.split("/").at(-1) ?? record.path,
			title: record.title,
		}));
}
