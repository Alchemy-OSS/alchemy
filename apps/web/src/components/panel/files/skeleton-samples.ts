import type { FsSearchResult } from "@alchemy/shared/file-search";
import type { FileEntry } from "@alchemy/shared/protocol";

// Shapes for Skullet's loading skeletons in the file manager. Only ever
// passed as `sample`: never shown, never a fallback.

const SAMPLE_TIME = 1_765_000_000_000;

export const SAMPLE_FILE_ENTRIES: FileEntry[] = [
	{
		editable: false,
		mode: "755",
		modifiedAt: SAMPLE_TIME,
		name: "sample-folder",
		path: "sample-folder",
		size: 4096,
		type: "directory",
	},
	{
		editable: false,
		mode: "755",
		modifiedAt: SAMPLE_TIME,
		name: "logs",
		path: "logs",
		size: 4096,
		type: "directory",
	},
	{
		editable: true,
		mode: "644",
		modifiedAt: SAMPLE_TIME,
		name: "server.properties",
		path: "server.properties",
		size: 1324,
		type: "file",
	},
	{
		editable: true,
		mode: "644",
		modifiedAt: SAMPLE_TIME,
		name: "sample-config.yml",
		path: "sample-config.yml",
		size: 286,
		type: "file",
	},
];

export const SAMPLE_NAME_SEARCH: FsSearchResult = {
	matches: [
		{ path: "/sample-folder/sample-config.yml", size: 286 },
		{ path: "/config/sample-settings.json", size: 1940 },
		{ path: "/sample-notes.txt", size: 512 },
	],
	scanned: 120,
	truncated: false,
};

export const SAMPLE_CONTENT_SEARCH: FsSearchResult = {
	matches: [
		{
			line: 4,
			path: "/server.properties",
			preview: "sample-setting=true",
			size: 1324,
		},
		{
			line: 12,
			path: "/server.properties",
			preview: "another-sample-setting=20",
			size: 1324,
		},
		{
			line: 2,
			path: "/config/sample-settings.json",
			preview: '  "sample": "a sample value",',
			size: 1940,
		},
	],
	scanned: 120,
	truncated: false,
};
