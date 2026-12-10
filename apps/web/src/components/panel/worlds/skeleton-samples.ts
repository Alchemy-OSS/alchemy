import type { WorldsResponse } from "@alchemy/shared/worlds";

// Sample data for the Worlds tab's loading skeleton. Skullet lays the real
// card out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

/** A vanilla server with its active world and one spare. */
export const SAMPLE_WORLDS: WorldsResponse = {
	active: "world",
	layout: "java-vanilla",
	worlds: [
		{
			active: true,
			dimensionPaths: [],
			layout: "java-vanilla",
			modifiedAt: 1_767_268_800_000,
			name: "world",
			path: "world",
			seed: "1234567890",
			sizeBytes: 268_435_456,
		},
		{
			active: false,
			dimensionPaths: [],
			layout: "java-vanilla",
			modifiedAt: 1_767_182_400_000,
			name: "creative",
			path: "creative",
			seed: null,
			sizeBytes: 67_108_864,
		},
	],
};
