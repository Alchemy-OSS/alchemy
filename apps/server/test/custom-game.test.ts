/**
 * Bring your own game (`@alchemy/shared/games-custom`): the API creates it
 * although no catalog lists it, refuses a new server without an app id or
 * with an unsafe start command, lets only `settings` change its startup
 * variables, and hands the runner the start command one argument per line.
 */
import { describe, expect, test } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { validateNewVariables, validateVariables } from "@alchemy/db/variables";
import { CreateServerInputSchema } from "@alchemy/shared/api";
import {
	LAUNCH_ARGS_SEPARATOR,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_IMAGE,
} from "@alchemy/shared/game-template-runner";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { GAMES } from "@alchemy/shared/games";
import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";
import { LaunchArgumentError } from "@alchemy/shared/games-env";
import { accessFor, type Permission } from "@alchemy/shared/permissions";

import { ApiHttpError } from "../src/lib/errors";
import { gameForNewServer, realVmRefusal } from "../src/lib/game-rules";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import { buildCatalog } from "../src/routes/catalog";
import { assertCanUpdate } from "../src/routes/servers";
import { createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const custom = GAMES[CUSTOM_STEAM_GAME_ID];
const { appId, launch, stopSignal, workdir } = STEAM_RUNNER_ENV;

const VALID = {
	[appId]: "232250",
	[launch]: "./srcds_run -game tf -port {{PORT_game}} +maxplayers 24",
};

const UNSAFE_COMMANDS = [
	"./srcds_run; rm -rf /",
	"./srcds_run && curl evil.example",
	"./srcds_run | tee log",
	"./srcds_run $(id)",
	"./srcds_run `id`",
	"./srcds_run > /data/out",
	"bash -c ./srcds_run",
	"/bin/sh",
	"../outside",
	"./.hidden",
	"./srcds_run {{SECRET_TOKEN}}",
	"./srcds_run -port {{PORT_rcon}}",
];

const keysOf = (issues: { key: string }[]) => issues.map((issue) => issue.key);

describe("bring your own game", () => {
	test("is created and runs on real VMs, but no catalog lists it", () => {
		expect(gameForNewServer(CUSTOM_STEAM_GAME_ID)).toBe(custom);
		expect(realVmRefusal(CUSTOM_STEAM_GAME_ID, "alchemy")).toBeNull();
		expect(realVmRefusal(CUSTOM_STEAM_GAME_ID, "hetzner")).toBeNull();
		expect(
			CreateServerInputSchema.safeParse({
				acceptEula: true,
				gameId: CUSTOM_STEAM_GAME_ID,
				location: "fsn1",
				name: "Own game",
				planId: "ember",
			}).success
		).toBe(true);
		expect(OFFERED_GAME_LIST.map((game) => game.id)).not.toContain(
			CUSTOM_STEAM_GAME_ID
		);
		const catalog = buildCatalog("disabled");
		expect(catalog.games.map((game) => game.id)).not.toContain(
			CUSTOM_STEAM_GAME_ID
		);
		expect(custom.image).toBe(STEAM_RUNNER_IMAGE);
		expect(custom.capAdd).toEqual([]);
	});

	test("a new server needs the app id and the start command", () => {
		expect(keysOf(validateNewVariables(custom, {}))).toEqual([appId, launch]);
		expect(keysOf(validateNewVariables(custom, { [appId]: "232250" }))).toEqual(
			[launch]
		);
		expect(
			keysOf(validateNewVariables(custom, { ...VALID, [launch]: "" }))
		).toEqual([launch]);
		expect(validateNewVariables(custom, VALID)).toEqual([]);
		// Games without required variables are unchanged.
		expect(validateNewVariables(GAMES.tf2, {})).toEqual([]);
	});

	test("unsafe start commands and values are refused", () => {
		for (const command of UNSAFE_COMMANDS) {
			const issues = validateNewVariables(custom, {
				...VALID,
				[launch]: command,
			});
			expect(keysOf(issues)).toEqual([launch]);
			// The message never echoes the value back.
			expect(issues[0]?.message).not.toContain(command);
		}
		for (const bad of ["0", "12a", "-1", "12345678901", "1 2"]) {
			expect(
				keysOf(validateNewVariables(custom, { ...VALID, [appId]: bad }))
			).toEqual([appId]);
		}
		for (const bad of ["../x", "/abs", ".hidden", "a/../b", "a b", "a;b"]) {
			expect(
				keysOf(validateNewVariables(custom, { ...VALID, [workdir]: bad }))
			).toEqual([workdir]);
		}
		expect(
			keysOf(validateNewVariables(custom, { ...VALID, [stopSignal]: "KILL" }))
		).toEqual([stopSignal]);
		expect(
			validateNewVariables(custom, {
				...VALID,
				[launch]: "./srcds_run -game tf -port {{SERVER_PORT}}",
				[stopSignal]: "INT",
				[workdir]: "bin/linux64",
			})
		).toEqual([]);
	});

	test("a change may not empty a required variable", () => {
		expect(keysOf(validateVariables(custom, { [launch]: "" }))).toEqual([
			launch,
		]);
		expect(validateVariables(custom, { [stopSignal]: "INT" })).toEqual([]);
	});

	test("only members with settings may change its startup variables", () => {
		const member = (...granted: Permission[]) => accessFor("member", granted);
		const change = { variables: { [launch]: "./other_server" } };
		expect(() =>
			assertCanUpdate(member("settings"), custom, change)
		).not.toThrow();
		for (const access of [
			member("mods"),
			member("console.read", "console.write"),
			member("files.read", "files.write"),
		]) {
			expect(() => assertCanUpdate(access, custom, change)).toThrow(
				ApiHttpError
			);
		}
	});

	test("the runner gets the start command one argument per line", () => {
		const config = buildRuntimeConfig({
			desiredState: "running",
			gameId: CUSTOM_STEAM_GAME_ID,
			localPort: null,
			planId: "ember",
			variables: new Map(Object.entries(VALID)),
		});
		expect(config.image).toBe(STEAM_RUNNER_IMAGE);
		expect(config.env[appId]).toBe("232250");
		const args = config.env[launch]?.split(LAUNCH_ARGS_SEPARATOR) ?? [];
		expect(args).toEqual([
			"./srcds_run",
			"-game",
			"tf",
			"-port",
			"27015",
			"+maxplayers",
			"24",
		]);
	});

	test("a stored unsafe start command never reaches the runner", () => {
		expect(() =>
			buildRuntimeConfig({
				desiredState: "running",
				gameId: CUSTOM_STEAM_GAME_ID,
				localPort: null,
				planId: "ember",
				variables: new Map(
					Object.entries({ ...VALID, [launch]: "./run; reboot" })
				),
			})
		).toThrow(LaunchArgumentError);
	});
});

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob],
});

const createBody = (variables: Record<string, string>) => ({
	acceptEula: true,
	gameId: CUSTOM_STEAM_GAME_ID,
	location: "hel1",
	name: "Own game",
	planId: "ember",
	variables,
});

describe("the create route", () => {
	itMongo("refuses a missing or unsafe start command", async () => {
		const app = createTestApp({ config: { provisionerDriver: "alchemy" } });
		const owner = await createUser("custom-owner");
		for (const variables of [
			{ [appId]: "232250" },
			{ ...VALID, [launch]: "./srcds_run; rm -rf /data" },
		]) {
			const response = await app.request(
				owner,
				"POST",
				"/api/servers",
				createBody(variables)
			);
			expect(response.status).toBe(400);
			const body = (await response.json()) as {
				error: { details: { key: string }[]; message: string };
			};
			expect(body.error.message).toBe("Invalid variables");
			expect(keysOf(body.error.details)).toEqual([launch]);
		}
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(0);
	});

	itMongo(
		"creates a server with a valid app id and start command",
		async () => {
			const app = createTestApp();
			const owner = await createUser("custom-owner-ok");
			const response = await app.request(
				owner,
				"POST",
				"/api/servers",
				createBody(VALID)
			);
			expect(response.status).toBe(201);
			const stored = await GameServer.findOne({ userId: owner.id })
				.lean()
				.exec();
			expect(stored?.gameId).toBe(CUSTOM_STEAM_GAME_ID);
		}
	);
});
