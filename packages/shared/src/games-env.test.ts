import { describe, expect, test } from "bun:test";

import { composedEnvKeys, GAMES, type GameId } from "./games";
import { heapMemoryMb, LaunchArgumentError, resolveGameEnv } from "./games-env";

const game = (id: GameId) => GAMES[id];

describe("resolveGameEnv", () => {
	test("Garry's Mod composes its launch arguments into ARGS", () => {
		expect(composedEnvKeys(game("gmod"))).toEqual(["ARGS"]);
		const env = resolveGameEnv(
			game("gmod"),
			{
				RCON_PASSWORD: "rc0n_Secret",
				SERVER_PASSWORD: "",
				WORKSHOP_COLLECTION: "123456",
			},
			{ memoryMb: 3328 }
		);
		expect(env.ARGS).toBe(
			"+rcon_password rc0n_Secret +sv_region 255 +host_workshop_collection 123456"
		);
		expect(env.RCON_PASSWORD).toBeUndefined();
		expect(env.SERVER_PASSWORD).toBeUndefined();
		expect(env.REGION).toBeUndefined();
		expect(env.PRODUCTION).toBe("1");
		expect(env.AUTOUPDATE).toBe("0");
		expect(env.PORT).toBe("27015");
		expect(env.MAP).toBe("gm_construct");
	});

	test("a generated secret is filled before the launch arguments are built", () => {
		const asked: string[] = [];
		const env = resolveGameEnv(
			game("gmod"),
			{},
			{
				fillGenerated: (v) => {
					asked.push(v.key);
					return "fallback_Secret";
				},
				memoryMb: 3328,
			}
		);
		expect(asked).toEqual(["RCON_PASSWORD"]);
		expect(env.ARGS).toBe("+rcon_password fallback_Secret +sv_region 255");
	});

	test("a value that would inject a launch argument is refused without echoing it", () => {
		for (const bad of [
			"-condebug",
			"+exec evil",
			"a b",
			"pa;ss",
			"$HOME",
			"`id`",
			'quo"te',
			"back\\slash",
			"a|b",
			"a&b",
			"a<b",
			"a>b",
			"tab\there",
		]) {
			let caught: unknown;
			try {
				resolveGameEnv(
					game("gmod"),
					{ SERVER_PASSWORD: bad },
					{ memoryMb: 3328 }
				);
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(LaunchArgumentError);
			expect((caught as Error).message).not.toContain(bad);
			expect((caught as LaunchArgumentError).key).toBe("SERVER_PASSWORD");
		}
	});

	test("envValues translate booleans and enums", () => {
		const terraria = resolveGameEnv(game("terraria"), {}, { memoryMb: 3328 });
		expect(terraria.autocreate).toBe("2");
		expect(terraria.difficulty).toBe("0");
		expect(terraria.secure).toBe("1");
		expect(terraria.seed).toBeUndefined();
		const l4d2Off = resolveGameEnv(game("l4d2"), {}, { memoryMb: 3328 });
		expect(l4d2Off.STEAM_GROUP_EXCLUSIVE).toBeUndefined();
		expect(l4d2Off.EXTRA_ARGS).toBe("-norestart");
		const l4d2On = resolveGameEnv(
			game("l4d2"),
			{ STEAM_GROUP_EXCLUSIVE: "true" },
			{ memoryMb: 3328 }
		);
		expect(l4d2On.STEAM_GROUP_EXCLUSIVE).toBe("1");
		const rust = resolveGameEnv(game("rust"), {}, { memoryMb: 7424 });
		expect(rust.RUST_OXIDE_ENABLED).toBe("0");
		expect(rust.RUST_SERVER_URL).toBe("");
		expect(rust.RUST_SERVER_QUERYPORT).toBe("28017");
	});

	test("Project Zomboid gets 75 percent of the game memory as heap", () => {
		expect(heapMemoryMb(7424)).toBe(5568);
		expect(heapMemoryMb(3329)).toBe(2496);
		const env = resolveGameEnv(game("project-zomboid"), {}, { memoryMb: 7424 });
		expect(env.MEMORY).toBe("5568m");
	});
});
