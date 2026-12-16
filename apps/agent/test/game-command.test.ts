/** A game's own container command (`GameDefinition.command`). */

import { describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { buildRunArgs, configHash } from "../src/runtime/docker-args";
import { configOf } from "./game-config";

const { gmod, l4d2 } = GAMES;

const runArgs = (config: GameRuntimeConfig) =>
	buildRunArgs(config, { dataDir: "/d", hash: "h" });

describe("a game's own command", () => {
	test("follows the image in the run arguments", () => {
		const args = runArgs(configOf(gmod, { command: gmod.command }));
		expect(gmod.command).toBeDefined();
		expect(args.slice(args.indexOf(gmod.image) + 1)).toEqual(
			gmod.command ?? []
		);
	});

	test("is left out for a game without one", () => {
		expect(runArgs(configOf(l4d2)).at(-1)).toBe(l4d2.image);
	});

	test("changes the hash, so the container is made again", () => {
		const config = configOf(gmod, { command: gmod.command });
		const { command: _, ...without } = config;
		expect(configHash(config, "/d")).not.toBe(configHash(without, "/d"));
	});
});
