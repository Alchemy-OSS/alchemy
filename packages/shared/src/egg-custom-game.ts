import { importEgg } from "./egg-import";
import { composeLaunchLine } from "./game-template-launch";
import { STEAM_RUNNER_ENV } from "./game-template-runner";
import { isLaunchArgValue } from "./games";
import { CUSTOM_STEAM_GAME_ID } from "./games-custom";
import { splitStartCommand } from "./start-command";

/**
 * A Pterodactyl egg turned into the startup values of the bring-your-own
 * game (`./games-custom`), for the deploy wizard's "Import an egg" button.
 *
 * The egg goes through the same importer as the game templates
 * (`./egg-import`), so an egg that installs anything but the standard
 * SteamCMD download, needs a Steam account or runs only on Windows is
 * refused. Its settings are written into the start command with their
 * default values; the egg's install script, config rewrites and texts are
 * never used. The result is only a suggestion: the API checks the values
 * again like typed ones.
 */

export type EggCustomGame =
	| {
			/** What the customer should know about the values. */
			notes: string[];
			ok: true;
			/** Startup variables of the bring-your-own game. */
			values: Record<string, string>;
	  }
	| { ok: false; reasons: string[] };

/** Largest egg file the wizard reads (eggs are a few kilobytes). */
export const EGG_FILE_MAX_BYTES = 512 * 1024;

/** A start command word: no space and no quote (the split takes no spaces in quotes). */
const PLAIN_WORD = /^[^\s"'\\]+$/;

class EggValueRefused extends Error {}

function filledLaunch(
	launch: readonly string[],
	variables: readonly { default: string; key: string }[]
): string[] | null {
	const values = new Map(variables.map((entry) => [entry.key, entry.default]));
	try {
		return composeLaunchLine(launch, values, {
			isValue: isLaunchArgValue,
			refuse: () => {
				throw new EggValueRefused();
			},
		});
	} catch (error) {
		if (error instanceof EggValueRefused) {
			return null;
		}
		throw error;
	}
}

interface Draft {
	runtime: { appId: number; launch: string[] };
	stop: { command: string } | { signal: "INT" | "TERM" };
	variables: { default: string; key: string }[];
}

/** The startup values of the bring-your-own game from a parsed egg file. */
export function eggToCustomGame(raw: unknown): EggCustomGame {
	const imported = importEgg(raw, { id: CUSTOM_STEAM_GAME_ID });
	if (!imported.ok) {
		return { ok: false, reasons: imported.reasons };
	}
	const draft = imported.draft as unknown as Draft;
	const filled = filledLaunch(draft.runtime.launch, draft.variables);
	if (draft.runtime.launch.length === 0) {
		return {
			ok: false,
			reasons: ["the start line of the egg is not plain words"],
		};
	}
	if (filled === null || !filled.every((word) => PLAIN_WORD.test(word))) {
		return {
			ok: false,
			reasons: [
				"a setting of the egg has a default value with a space or another character a start command cannot hold: type the start command yourself",
			],
		};
	}
	const command = filled.join(" ");
	const split = splitStartCommand(command);
	if (!split.ok) {
		return { ok: false, reasons: [split.reason] };
	}
	const notes: string[] = [];
	if (draft.variables.length > 0) {
		notes.push(
			"The egg's settings were written into the start command with their default values. Change them there."
		);
	}
	const signal = "signal" in draft.stop ? draft.stop.signal : "TERM";
	if ("command" in draft.stop) {
		notes.push(
			`The egg stops the game with the console command "${draft.stop.command}". Alchemy stops it with a signal, so check that the game saves on stop, or send the command from the console first.`
		);
	}
	return {
		notes,
		ok: true,
		values: {
			[STEAM_RUNNER_ENV.appId]: String(draft.runtime.appId),
			[STEAM_RUNNER_ENV.launch]: command,
			[STEAM_RUNNER_ENV.stopSignal]: signal,
		},
	};
}
