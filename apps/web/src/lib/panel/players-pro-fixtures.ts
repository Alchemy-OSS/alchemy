import type { PlayerListsResponse } from "@alchemy/shared/api";

/** Lists shared by the players-pro test files. */
export const LISTS: PlayerListsResponse = {
	lists: [
		{
			entries: [{ detail: "Level 4", name: "Alex", uuid: "uuid-alex" }],
			key: "ops",
			label: "Operators",
			path: "ops.json",
		},
		{
			entries: [
				{ detail: null, name: "Alex", uuid: null },
				{ detail: null, name: "Steve", uuid: null },
			],
			key: "whitelist",
			label: "Whitelist",
			path: "whitelist.json",
		},
		{
			entries: [{ detail: "Griefing", name: "Herobrine", uuid: null }],
			key: "banned",
			label: "Banned players",
			path: "banned-players.json",
		},
		{
			entries: [{ detail: null, name: "10.0.0.1", uuid: null }],
			key: "banned-ips",
			label: "Banned IPs",
			path: "banned-ips.json",
		},
	],
};
