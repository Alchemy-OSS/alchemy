import { describe, expect, test } from "bun:test";

import { AGENT_FEATURES } from "./agent-features";
import {
	ExtraMountSchema,
	GAMES,
	GameDefinitionSchema,
	isSafeMountSource,
	isSafeMountTarget,
} from "./games";
import { GameRuntimeConfigSchema } from "./protocol";

/** More games: extra mounts of a game definition and their runtime config. */

describe("extra mounts", () => {
	test("source paths", () => {
		expect(isSafeMountSource("garrysmod/data")).toBe(true);
		expect(isSafeMountSource("a")).toBe(true);
		for (const bad of [
			"",
			"/abs",
			"trailing/",
			"a//b",
			"../up",
			"a/../b",
			"./a",
			"a/.",
			"a:b",
			"a b",
			"a\\b",
			"a\nb",
			"x".repeat(256),
		]) {
			expect(isSafeMountSource(bad)).toBe(false);
		}
	});

	test("target paths", () => {
		expect(isSafeMountTarget("/home/gmod/server/garrysmod/data")).toBe(true);
		for (const bad of ["/", "relative", "/a/../b", "/a//b", "/a:b", "/a/"]) {
			expect(isSafeMountTarget(bad)).toBe(false);
		}
		expect(
			ExtraMountSchema.safeParse({ source: "../x", target: "/x" }).success
		).toBe(false);
	});

	test("a mount must not hide the data mount or map to another path", () => {
		const gmod = structuredClone(GAMES.gmod);
		const hiding = {
			...gmod,
			extraMounts: [{ source: "x", target: "/home/gmod" }],
		};
		expect(GameDefinitionSchema.safeParse(hiding).success).toBe(false);
		const elsewhere = {
			...gmod,
			extraMounts: [
				{ source: "other", target: "/home/gmod/server/garrysmod/data" },
			],
		};
		expect(GameDefinitionSchema.safeParse(elsewhere).success).toBe(false);
	});

	test("the runtime config carries mounts and the stop grace as optional fields", () => {
		const base = {
			autoStart: true,
			cpuLimit: 2,
			dataMountPath: "/home/gmod/server",
			env: {},
			fileOwner: "1000:1000",
			gameId: "gmod",
			image: GAMES.gmod.image,
			memoryLimitMb: 3328,
			ports: [],
			query: "a2s",
			startedPattern: "x",
			stopCommand: "quit",
		};
		const old = GameRuntimeConfigSchema.parse(base);
		expect(old.extraMounts).toBeUndefined();
		expect(old.stopTimeoutSeconds).toBeUndefined();
		const parsed = GameRuntimeConfigSchema.parse({
			...base,
			extraMounts: GAMES.gmod.extraMounts,
			stopTimeoutSeconds: 120,
		});
		expect(parsed.extraMounts).toHaveLength(1);
		expect(
			GameRuntimeConfigSchema.safeParse({
				...base,
				extraMounts: [{ source: "../etc", target: "/etc" }],
			}).success
		).toBe(false);
		expect(
			GameRuntimeConfigSchema.safeParse({ ...base, stopTimeoutSeconds: 151 })
				.success
		).toBe(false);
		expect(AGENT_FEATURES).toContain("stop-timeout");
		expect(AGENT_FEATURES).toContain("extra-mounts");
	});
});
