import { STEAM_RUNNER_ENV } from "@alchemy/shared/game-template-runner";
import type { GameDefinition } from "@alchemy/shared/games";
import { isCustomGameId } from "@alchemy/shared/games-custom";
import { VARIABLE_VALUE_MAX_CHARS } from "@alchemy/shared/games-env";

/**
 * The deploy wizard keeps the startup values of "bring your own game" in
 * the URL like its other choices, so a reload or the back button keeps a
 * typed start command. Only the bring-your-own game is mirrored: other
 * games start from their defaults. The API checks the values again.
 */

/** Search param of each mirrored variable. */
const PARAMS: Readonly<Record<string, string>> = {
	[STEAM_RUNNER_ENV.appId]: "appId",
	[STEAM_RUNNER_ENV.display]: "display",
	[STEAM_RUNNER_ENV.launch]: "command",
	[STEAM_RUNNER_ENV.stopSignal]: "stop",
	[STEAM_RUNNER_ENV.workdir]: "folder",
};

/** The game's variable values with the ones the URL holds on top. */
export function customVariablesFromUrl(
	game: GameDefinition,
	defaults: Record<string, string>,
	params: Pick<URLSearchParams, "get">
): Record<string, string> {
	if (!isCustomGameId(game.id)) {
		return defaults;
	}
	const values = { ...defaults };
	for (const variable of game.variables) {
		const param = PARAMS[variable.key];
		const value = param ? params.get(param) : null;
		if (value !== null) {
			values[variable.key] = value.slice(0, VARIABLE_VALUE_MAX_CHARS);
		}
	}
	return values;
}

/** Mirror the values that differ from the defaults into `params`. */
export function setCustomVariableParams(
	params: URLSearchParams,
	game: GameDefinition | undefined,
	values: Record<string, string>
): void {
	if (!(game && isCustomGameId(game.id))) {
		return;
	}
	for (const variable of game.variables) {
		const param = PARAMS[variable.key];
		const value = values[variable.key];
		if (param && value !== undefined && value !== variable.default) {
			params.set(param, value);
		}
	}
}
