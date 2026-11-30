import {
	FRAMEWORK_NAMES,
	isSafePluginName,
	type ModFramework,
	type SourcePlugin,
} from "@alchemy/shared/source-mods";

import { formatBytes } from "./format";

/**
 * Upload rules for the Plugins list of the Source games (Mods tab). The
 * files go through the same upload route as the Files tab; these checks
 * only stop uploads that would fail or would not show up as a plugin.
 */

/**
 * Largest file one upload request may carry. Same value as
 * `MAX_UPLOAD_BYTES` in apps/server/src/routes/files.ts, which the web app
 * cannot import. Keep the two equal.
 */
export const MAX_PLUGIN_UPLOAD_BYTES = 2 * 1024 ** 3;

/** Why the upload control is not offered, or null when it is. */
export type PluginUploadBlock =
	/** CounterStrikeSharp plugins are folders, which this control does not take. */
	| "folders"
	/** The framework has to be installed first. */
	| "framework-missing"
	/** The person may not change files on this server. */
	| "no-permission";

export function pluginUploadBlock(input: {
	canWriteFiles: boolean;
	framework: ModFramework;
	frameworkInstalled: boolean;
}): PluginUploadBlock | null {
	if (input.framework !== "sourcemod") {
		return "folders";
	}
	if (!input.frameworkInstalled) {
		return "framework-missing";
	}
	return input.canWriteFiles ? null : "no-permission";
}

/** Short line shown in place of the upload control. */
export function pluginUploadBlockText(
	block: PluginUploadBlock,
	framework: ModFramework
): string {
	switch (block) {
		case "folders":
			return `${FRAMEWORK_NAMES[framework]} plugins are folders. Upload the plugin's folder into the plugins folder in Files.`;
		case "framework-missing":
			return `Install ${FRAMEWORK_NAMES[framework]} first`;
		default:
			return "You need permission to change files to upload plugins. Ask the server owner.";
	}
}

/** A picked or dropped file, with the folder it was in ("" when none). */
export interface PluginFileCandidate {
	name: string;
	/** Folder inside the drop, "" for a file dropped on its own. */
	relativeDir: string;
	size: number;
}

export interface PluginFileRefusal {
	/** File or folder name as the person picked it. */
	name: string;
	reason: string;
}

export interface PluginFileCheck<T extends PluginFileCandidate> {
	/** New plugins, ready to upload. */
	accepted: T[];
	refused: PluginFileRefusal[];
	/** Files with the same name as a plugin that is switched on: ask "Replace?" first. */
	replacing: T[];
}

const SMX_EXTENSION = /\.smx$/i;
const SOURCE_EXTENSION = /\.sp$/i;
const ARCHIVE_EXTENSION = /\.(zip|rar|7z|tar|gz|tgz)$/i;

function wrongTypeReason(name: string): string {
	if (SOURCE_EXTENSION.test(name)) {
		return "This is the plugin's source code. Upload the compiled .smx file instead.";
	}
	if (ARCHIVE_EXTENSION.test(name)) {
		return "This is an archive. Unpack it on your computer and upload the .smx file inside.";
	}
	return "Not a SourceMod plugin. Plugins are .smx files.";
}

function nameReason(name: string): string | null {
	if (!SMX_EXTENSION.test(name)) {
		return wrongTypeReason(name);
	}
	if (!name.endsWith(".smx")) {
		return "Rename it so it ends in .smx in small letters.";
	}
	if (!isSafePluginName(name, "sourcemod")) {
		return "Rename it using only letters, numbers, dots, dashes and underscores (at most 120 characters).";
	}
	return null;
}

/**
 * Sorts SourceMod plugin files before an upload into the plugins folder:
 * which go up, which replace a plugin that is already there and which are
 * refused, with a reason per refused file a person can act on.
 */
export function checkPluginFiles<T extends PluginFileCandidate>(
	files: readonly T[],
	options: { maxBytes: number; plugins: readonly SourcePlugin[] }
): PluginFileCheck<T> {
	const result: PluginFileCheck<T> = {
		accepted: [],
		refused: [],
		replacing: [],
	};
	const folders = new Set<string>();
	const seen = new Set<string>();
	for (const file of files) {
		if (file.relativeDir !== "") {
			const folder = file.relativeDir.split("/")[0] ?? file.relativeDir;
			if (!folders.has(folder)) {
				folders.add(folder);
				result.refused.push({
					name: `${folder}/`,
					reason:
						"Folders are not uploaded here. Open the folder and pick the .smx files.",
				});
			}
			continue;
		}
		const reason = nameReason(file.name);
		if (reason) {
			result.refused.push({ name: file.name, reason });
			continue;
		}
		if (file.size <= 0) {
			result.refused.push({ name: file.name, reason: "The file is empty." });
			continue;
		}
		if (file.size > options.maxBytes) {
			result.refused.push({
				name: file.name,
				reason: `Larger than the ${formatBytes(options.maxBytes)} upload limit.`,
			});
			continue;
		}
		if (seen.has(file.name)) {
			result.refused.push({
				name: file.name,
				reason: "Picked twice. It is uploaded once.",
			});
			continue;
		}
		seen.add(file.name);
		const existing = options.plugins.filter(
			(plugin) => plugin.name === file.name
		);
		if (existing.some((plugin) => plugin.disabled)) {
			result.refused.push({
				name: file.name,
				reason:
					"A plugin with this name is switched off. Remove it first, then upload the new file.",
			});
			continue;
		}
		if (existing.length > 0) {
			result.replacing.push(file);
			continue;
		}
		result.accepted.push(file);
	}
	return result;
}
