/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { STEAM_RUNNER_ENV } from "@alchemy/shared/game-template-runner";
import { GAMES } from "@alchemy/shared/games";
import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";

import { variableError } from "@/lib/panel/settings-variables";
import {
	buildCreateInput,
	defaultVariables,
	deploySearchParams,
	initialDeployState,
	isPlanAllowed,
} from "./deploy-state";

const custom = GAMES[CUSTOM_STEAM_GAME_ID];
const { appId, launch, stopSignal } = STEAM_RUNNER_ENV;
const COMMAND = "./srcds_run -game tf -port {{PORT_game}}";
const suggest = () => "Suggested";

const draft = (variables: Record<string, string>) => ({
	gameId: CUSTOM_STEAM_GAME_ID,
	location: "hel1" as const,
	name: "Own game",
	planId: "ember" as const,
	variables: { ...defaultVariables(custom), ...variables },
});

describe("bring your own game in the deploy wizard", () => {
	test("is a game the wizard creates", () => {
		expect(isPlanAllowed("ember", CUSTOM_STEAM_GAME_ID)).toBe(true);
		const state = initialDeployState(
			new URLSearchParams({ game: CUSTOM_STEAM_GAME_ID }),
			suggest
		);
		expect(state.draft.gameId).toBe(CUSTOM_STEAM_GAME_ID);
		// Off-list games are still dropped.
		expect(
			initialDeployState(new URLSearchParams({ game: "zps" }), suggest).draft
				.gameId
		).toBeNull();
	});

	test("the typed values survive a reload through the URL", () => {
		const values = {
			[appId]: "232250",
			[launch]: COMMAND,
			[stopSignal]: "INT",
		};
		const params = deploySearchParams(draft(values), 3);
		expect(params.get("appId")).toBe("232250");
		expect(params.get("command")).toBe(COMMAND);
		expect(params.get("stop")).toBe("INT");
		// Defaults stay out of the URL.
		expect(params.get("folder")).toBeNull();
		const restored = initialDeployState(params, suggest);
		expect(restored.draft.variables).toEqual(draft(values).variables);
		expect(restored.step).toBe(3);
		// Other games never read these params.
		const tf2 = initialDeployState(
			new URLSearchParams({ command: COMMAND, game: "tf2" }),
			suggest
		);
		expect(tf2.draft.variables).toEqual(defaultVariables(GAMES.tf2));
	});

	test("a missing or unsafe start command stops the create", () => {
		const missing = buildCreateInput(draft({ [appId]: "232250" }));
		expect(!missing.ok && missing.errors[launch]).toBe("Required");
		const unsafe = buildCreateInput(
			draft({ [appId]: "232250", [launch]: "./srcds_run; rm -rf /" })
		);
		expect(!unsafe.ok && unsafe.errors[launch]).toContain("no shell");
		const fine = buildCreateInput(
			draft({ [appId]: "232250", [launch]: COMMAND })
		);
		expect(fine.ok && fine.input.variables).toEqual({
			[appId]: "232250",
			[launch]: COMMAND,
		});
	});

	test("the panel shows the same refusal before Save", () => {
		const variable = custom.variables.find((entry) => entry.key === launch);
		if (!variable) {
			throw new Error("no start command variable");
		}
		expect(variableError(variable, "")).toBe("Required");
		expect(variableError(variable, "./run && reboot")).toContain("no shell");
		expect(variableError(variable, COMMAND)).toBeNull();
	});
});
