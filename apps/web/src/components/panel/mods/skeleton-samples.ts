import type { InstalledDatapacksResponse } from "@alchemy/shared/datapacks";
import type { ModpackHit, ModpackPreflight } from "@alchemy/shared/modpacks";
import type {
	InstalledModsResponse,
	ModSearchHit,
	ModVersion,
} from "@alchemy/shared/mods";
import type { SourceAdminsResponse } from "@alchemy/shared/source-admins";
import type { SourceModsResponse } from "@alchemy/shared/source-mods";

// Shapes for Skullet's loading skeletons in the Mods tab. Only ever passed
// as `sample`: never shown, never a fallback. Nothing here names a real
// project, and no row carries a Modrinth match or an icon, so drawing a
// sample fetches nothing.

const SAMPLE_TIME = 1_765_000_000_000;
const SAMPLE_DATE = "2026-11-20T12:00:00.000Z";

export const SAMPLE_INSTALLED_MODS: InstalledModsResponse = {
	mods: [
		{
			disabled: false,
			fileName: "sample-plugin-2.4.1.jar",
			modifiedAt: SAMPLE_TIME,
			modrinth: null,
			path: "plugins/sample-plugin-2.4.1.jar",
			sizeBytes: 1_482_000,
			source: {
				kind: "hangar",
				projectId: "sample/sample-plugin",
				title: "Sample plugin",
				versionId: "sample-version-a",
				versionNumber: "2.4.1",
			},
		},
		{
			disabled: false,
			fileName: "another-sample-1.0.jar",
			modifiedAt: SAMPLE_TIME,
			modrinth: null,
			path: "plugins/another-sample-1.0.jar",
			sizeBytes: 356_000,
			source: null,
		},
		{
			disabled: false,
			fileName: "sample-tools-5.2.0.jar",
			modifiedAt: SAMPLE_TIME,
			modrinth: null,
			path: "plugins/sample-tools-5.2.0.jar",
			sizeBytes: 2_904_000,
			source: null,
		},
	],
	reason: null,
	target: {
		directory: "plugins",
		gameVersion: "1.21.4",
		kind: "plugin",
		loaders: ["paper"],
		serverType: "PAPER",
	},
};

function sampleHit(
	id: string,
	title: string,
	description: string
): ModSearchHit {
	return {
		author: "sample-author",
		categories: ["utility", "management"],
		dateModified: SAMPLE_DATE,
		description,
		downloads: 184_000,
		follows: 1200,
		iconUrl: null,
		projectId: id,
		projectType: "plugin",
		slug: id,
		title,
	};
}

export const SAMPLE_SEARCH_HITS: ModSearchHit[] = [
	sampleHit(
		"sample-hit-a",
		"Sample project",
		"A sample description that runs to about two lines on a result card."
	),
	sampleHit(
		"sample-hit-b",
		"Another sample",
		"A shorter sample description for the second card."
	),
	sampleHit(
		"sample-hit-c",
		"Sample tools",
		"Sample text standing in for what a project says about itself."
	),
	sampleHit(
		"sample-hit-d",
		"Sample worlds",
		"One more sample description, long enough to wrap onto a second line."
	),
];

function samplePack(id: string, title: string): ModpackHit {
	return {
		author: "sample-author",
		description:
			"A sample modpack description that runs to about two lines on a card.",
		downloads: 92_000,
		gameVersions: ["1.21.1"],
		iconUrl: null,
		loaders: ["fabric"],
		minMemoryMb: null,
		packId: id,
		pageUrl: "https://example.com/sample-pack",
		slug: id,
		source: "modrinth",
		title,
		updatedAt: SAMPLE_DATE,
	};
}

export const SAMPLE_MODPACK_HITS: ModpackHit[] = [
	samplePack("sample-pack-a", "Sample pack"),
	samplePack("sample-pack-b", "Another sample pack"),
	samplePack("sample-pack-c", "Sample adventure"),
	samplePack("sample-pack-d", "Sample tech pack"),
];

export const SAMPLE_MODPACK_PREFLIGHT: ModpackPreflight = {
	disk: { freeBytes: 20_000_000_000, ok: true, requiredBytes: 900_000_000 },
	memory: {
		availableMb: 8192,
		ok: true,
		recommendedMb: null,
		requiredMb: 6144,
		suggestedPlanId: null,
	},
	ok: true,
	version: null,
	warnings: [],
};

function sampleVersion(id: string, versionNumber: string): ModVersion {
	return {
		datePublished: SAMPLE_DATE,
		dependencies: [],
		downloads: 24_000,
		files: [
			{
				filename: `sample-${versionNumber}.jar`,
				primary: true,
				sha1: "",
				sha512: "",
				size: 1_250_000,
				url: "https://example.com/sample.jar",
			},
		],
		gameVersions: ["1.21.4", "1.21.3", "1.21.2"],
		id,
		loaders: ["paper"],
		name: `Sample ${versionNumber}`,
		projectId: "sample-project",
		versionNumber,
		versionType: "release",
	};
}

export const SAMPLE_MOD_VERSIONS: ModVersion[] = [
	sampleVersion("sample-version-a", "3.2.0"),
	sampleVersion("sample-version-b", "3.1.4"),
	sampleVersion("sample-version-c", "3.1.0"),
];

export const SAMPLE_INSTALLED_DATAPACKS: InstalledDatapacksResponse = {
	datapacks: [
		{
			fileName: "sample-datapack-1.4.zip",
			folder: false,
			modifiedAt: SAMPLE_TIME,
			modrinth: null,
			path: "world/datapacks/sample-datapack-1.4.zip",
			sizeBytes: 412_000,
		},
		{
			fileName: "another-sample",
			folder: true,
			modifiedAt: SAMPLE_TIME,
			modrinth: null,
			path: "world/datapacks/another-sample",
			sizeBytes: 0,
		},
	],
	reason: null,
	target: {
		directory: "world/datapacks",
		gameVersion: "1.21.4",
		world: "world",
	},
};

export const SAMPLE_SOURCE_MODS: SourceModsResponse = {
	catalog: [
		{
			description: "A sample catalog entry with a one line description.",
			homepage: "https://example.com/sample-plugin",
			id: "sample-catalog-a",
			installedVersion: null,
			kind: "plugin",
			licence: "MIT",
			name: "Sample plugin",
			requires: [],
			sizeBytes: 48_000,
			version: "1.0.0",
		},
		{
			description: "Another sample entry, a little longer than the first one.",
			homepage: "https://example.com/sample-extension",
			id: "sample-catalog-b",
			installedVersion: null,
			kind: "extension",
			licence: null,
			name: "Sample extension",
			requires: [],
			sizeBytes: 320_000,
			version: "2.1.0",
		},
	],
	framework: {
		installed: true,
		name: "SourceMod",
		packages: [
			{
				id: "metamod",
				installed: true,
				latestVersion: "2.0.0",
				name: "Metamod:Source",
				version: "2.0.0",
			},
			{
				id: "sourcemod",
				installed: true,
				latestVersion: "1.12.0",
				name: "SourceMod",
				version: "1.12.0",
			},
		],
		updateAvailable: false,
	},
	plugins: [
		{
			disabled: false,
			modifiedAt: SAMPLE_TIME,
			name: "sample-plugin.smx",
			path: "tf/addons/sourcemod/plugins/sample-plugin.smx",
			sizeBytes: 24_000,
		},
		{
			disabled: false,
			modifiedAt: SAMPLE_TIME,
			name: "another-sample.smx",
			path: "tf/addons/sourcemod/plugins/another-sample.smx",
			sizeBytes: 12_000,
		},
	],
	reason: null,
	target: {
		addonsDir: "tf/addons",
		disabledDir: "tf/addons/sourcemod/plugins/disabled",
		framework: "sourcemod",
		frameworkDir: "tf/addons/sourcemod",
		gameDir: "tf",
		pluginsDir: "tf/addons/sourcemod/plugins",
	},
};

export const SAMPLE_SOURCE_ADMINS: SourceAdminsResponse = {
	admins: [
		{
			flags: "",
			immunity: 100,
			name: "Sample owner",
			role: "root",
			steamId64: "76561190000000001",
		},
		{
			flags: "",
			immunity: 50,
			name: "Sample admin",
			role: "admin",
			steamId64: "76561190000000002",
		},
	],
	path: "tf/addons/sourcemod/configs/admins_simple.ini",
	unmanaged: 0,
};
