import { toObjectId } from "@alchemy/db/ids";
import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import {
	InstalledModRecord,
	type InstalledModRecordFields,
} from "@alchemy/db/models/installed-mod.model";
import { DATAPACK_PATH } from "@alchemy/shared/datapacks";
import { GAMES } from "@alchemy/shared/games";
import {
	type InstalledMod,
	isSafeJarName,
	type ModTarget,
	type ModVersion,
	modTargetFor,
	type PluginSource,
	primaryModFile,
} from "@alchemy/shared/mods";

import { badRequest, conflict } from "../lib/errors";
import type { TunnelHub } from "../tunnel/hub";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { ModrinthClient } from "./modrinth";
import {
	assertModrinthDownload,
	chooseVersion,
	identifyBySha1,
	listFolder,
} from "./modrinth-files";

const JAR_SUFFIX = /\.jar(\.disabled)?$/;
const DISABLED_SUFFIX = /\.disabled$/;

type ServerVariables = Pick<GameServerFields, "gameId" | "variables">;

/** Catalog defaults merged with the server's overrides. */
export function effectiveVariables(
	server: ServerVariables
): Record<string, string> {
	const game = GAMES[server.gameId];
	const overrides =
		server.variables instanceof Map
			? Object.fromEntries(server.variables.entries())
			: { ...((server.variables ?? {}) as Record<string, string>) };
	const out: Record<string, string> = {};
	for (const variable of game?.variables ?? []) {
		out[variable.key] = overrides[variable.key] ?? variable.default;
	}
	return { ...out, ...overrides };
}

/** Why a server has no mod target (shown instead of the mods UI). */
export function unsupportedReason(server: ServerVariables): string {
	if (server.gameId !== "minecraft-java") {
		const hasWorkshop = (GAMES[server.gameId]?.variables ?? []).some(
			(variable) => variable.group === "workshop"
		);
		return hasWorkshop
			? "Mods and plugins are available for Minecraft Java servers. Use the workshop variables for this game."
			: "Mods and plugins are available for Minecraft Java servers.";
	}
	const type = (effectiveVariables(server).TYPE ?? "").toUpperCase();
	if (type === "MODRINTH") {
		return "Mods are managed by the Modrinth modpack.";
	}
	return "Vanilla servers can't load plugins. Switch Server type to Paper or Fabric.";
}

/** The server's mod target, or 409 `mods_unsupported`. */
export async function requireModTarget(
	modrinth: Pick<ModrinthClient, "latestRelease">,
	server: ServerVariables
): Promise<ModTarget> {
	if (server.gameId !== "minecraft-java") {
		throw conflict(unsupportedReason(server), "mods_unsupported");
	}
	const target = modTargetFor(
		server.gameId,
		effectiveVariables(server),
		await modrinth.latestRelease()
	);
	if (!target) {
		throw conflict(unsupportedReason(server), "mods_unsupported");
	}
	return target;
}

/** Whether a Modrinth version can run on the target. */
export function isCompatible(version: ModVersion, target: ModTarget): boolean {
	const loaderOk = version.loaders.some((loader) =>
		target.loaders.includes(loader)
	);
	const versionOk =
		!target.gameVersion || version.gameVersions.includes(target.gameVersion);
	return loaderOk && versionOk;
}

export interface ModInstallPlan {
	file: { filename: string; sha1: string; size: number; url: string };
	path: string;
	projectTitle: string;
	/** v4 F6: where the file comes from (default modrinth). */
	source?: PluginSource;
	version: ModVersion;
}

/**
 * Resolve what to install and validate it server-side (F4): the file must
 * come from cdn.modrinth.com, be a safe `.jar` name and fit the size cap.
 */
export async function planModInstall(
	modrinth: ModrinthClient,
	target: ModTarget,
	input: { projectId: string; versionId?: string }
): Promise<ModInstallPlan> {
	const project = await modrinth.project(input.projectId);
	const mcVersion = target.gameVersion ? ` ${target.gameVersion}` : "";
	const version = await chooseVersion(modrinth, project.id, input.versionId, {
		fits: (candidate) => isCompatible(candidate, target),
		misfit: `That version does not support ${target.loaders[0]}${mcVersion}`,
		newest: async () => (await modrinth.versions(project.id, target))[0],
		none: `No version of ${project.title} supports this server (${target.loaders.join("/")}${mcVersion})`,
	});
	const file = primaryModFile(version);
	if (!file) {
		throw badRequest("That version has no downloadable file");
	}
	assertModrinthDownload(file);
	if (!isSafeJarName(file.filename)) {
		throw badRequest("Only .jar files can be installed");
	}
	return {
		file,
		path: `${target.directory}/${file.filename}`,
		projectTitle: project.title,
		version,
	};
}

/** Download the planned file onto the VM and record it. */
export async function installMod(
	deps: { hub: Pick<TunnelHub, "call">; serverId: string; userId: string },
	plan: ModInstallPlan
): Promise<InstalledMod> {
	await deps.hub.call(
		deps.serverId,
		"fs.pull",
		{ path: plan.path, url: plan.file.url },
		{ timeoutMs: rpcTimeoutFor("fs.pull") }
	);
	await InstalledModRecord.findOneAndUpdate(
		{ path: plan.path, serverId: toObjectId(deps.serverId) },
		{
			$set: {
				installedBy: deps.userId,
				projectId: plan.version.projectId,
				sha1: plan.file.sha1,
				source: plan.source ?? "modrinth",
				title: plan.projectTitle,
				versionId: plan.version.id,
				versionNumber: plan.version.versionNumber,
			},
		},
		{ upsert: true }
	).exec();
	const record = {
		projectId: plan.version.projectId,
		title: plan.projectTitle,
		versionId: plan.version.id,
		versionNumber: plan.version.versionNumber,
	};
	const source = plan.source ?? "modrinth";
	return {
		disabled: false,
		fileName: plan.file.filename,
		modifiedAt: Date.now(),
		modrinth: source === "modrinth" ? record : null,
		path: plan.path,
		sizeBytes: plan.file.size,
		source: { kind: source, ...record },
	};
}

type RecordLean = InstalledModRecordFields & { _id: unknown };

/** Installed jars of the target directory joined with install records. */
export async function listInstalledMods(
	deps: {
		hub: Pick<TunnelHub, "call">;
		modrinth: ModrinthClient;
		serverId: string;
	},
	target: ModTarget
): Promise<InstalledMod[]> {
	const entries = await listFolder(deps.hub, deps.serverId, target.directory);
	const jars = entries.filter(
		(entry) => entry.type === "file" && JAR_SUFFIX.test(entry.name)
	);
	const records = await InstalledModRecord.find({
		serverId: toObjectId(deps.serverId),
	})
		.lean<RecordLean[]>()
		.exec();
	const byPath = new Map(records.map((record) => [record.path, record]));
	const mods: InstalledMod[] = jars.map((entry) => {
		const enabledPath = entry.path.replace(DISABLED_SUFFIX, "");
		const record = byPath.get(enabledPath) ?? byPath.get(entry.path);
		return {
			disabled: DISABLED_SUFFIX.test(entry.name),
			fileName: entry.name,
			modifiedAt: entry.modifiedAt,
			modrinth:
				record && (record.source ?? "modrinth") === "modrinth"
					? {
							projectId: record.projectId,
							title: record.title,
							versionId: record.versionId,
							versionNumber: record.versionNumber,
						}
					: null,
			path: entry.path,
			sizeBytes: entry.size,
			source: record
				? {
						kind: record.source ?? "modrinth",
						projectId: record.projectId,
						title: record.title,
						versionId: record.versionId,
						versionNumber: record.versionNumber,
					}
				: null,
		};
	});
	await identifyBySha1(
		deps,
		mods.filter((mod) => !(mod.modrinth || mod.source))
	);
	return mods.sort((a, b) => a.fileName.localeCompare(b.fileName));
}

/**
 * Install records of the mods and plugins from Modrinth (at most `limit`):
 * datapacks share the collection but are not mods, so they are left out
 * (verify-B datapacks 4).
 */
export function modrinthModRecords(serverId: string, limit: number) {
	return InstalledModRecord.find({
		path: { $not: DATAPACK_PATH },
		serverId: toObjectId(serverId),
		source: { $in: ["modrinth", null] },
	})
		.limit(limit)
		.lean()
		.exec();
}
