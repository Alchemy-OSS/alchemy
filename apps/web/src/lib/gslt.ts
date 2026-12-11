import {
	type GameDefinition,
	gameVariableWithRole,
} from "@alchemy/shared/games";
import { missingPublicPlayVariables } from "@alchemy/shared/games-env";

/**
 * Steam Game Server Login Token warnings (v5 B10). Variables marked
 * `requiredForPublicPlay` (CS2's `SRCDS_TOKEN`) block internet play while
 * empty: the server runs LAN-only. TF2 still accepts internet players
 * without a token, but Valve lists such servers poorly, so it gets a
 * softer note. Masked secrets ("••••••") count as set. The token is the
 * variable with role `gslt` in the definition (Garry's Mod has one too);
 * games without such a variable never show the helper.
 */

const GSLT_URL = "https://steamcommunity.com/dev/managegameservers";

export interface PublicPlayWarning {
	/** Where to get a token. */
	href: string;
	key: string;
	message: string;
	/** "blocking": nobody can join over the internet; "advisory": works, but limited. */
	severity: "blocking" | "advisory";
	title: string;
}

/** The Steam app id a token is created for (the game's own app id). */
export function gsltAppId(game: GameDefinition): string {
	return game.steamAppId === undefined ? "" : String(game.steamAppId);
}

/** Whether the game has a Steam token variable, so the helper can appear. */
export function hasGsltHelper(game: GameDefinition): boolean {
	return (
		gameVariableWithRole(game, "gslt") !== undefined &&
		game.steamAppId !== undefined
	);
}

/** Warnings for the current variable values (empty when none apply). */
export function publicPlayWarnings(
	game: GameDefinition,
	values: Record<string, string>
): PublicPlayWarning[] {
	if (!hasGsltHelper(game)) {
		return [];
	}
	const blocking = missingPublicPlayVariables(game, values).map(
		(variable): PublicPlayWarning => ({
			href: GSLT_URL,
			key: variable.key,
			message: `Without a ${variable.label} the server is LAN-only: nobody can join over the internet. Create one for app ${gsltAppId(game)} and paste it into ${variable.label}.`,
			severity: "blocking",
			title: `${game.shortName} needs a ${variable.label} for internet play`,
		})
	);
	if (blocking.length > 0) {
		return blocking;
	}
	const token = gameVariableWithRole(game, "gslt");
	if (
		!token ||
		token.requiredForPublicPlay === true ||
		(values[token.key] ?? token.default).trim() !== ""
	) {
		return [];
	}
	return [
		{
			href: GSLT_URL,
			key: token.key,
			message: `Players can join by address, but without a ${token.label} the server is not listed reliably in the ${game.shortName} server browser. Create one for app ${gsltAppId(game)} to fix that.`,
			severity: "advisory",
			title: `Add a ${token.label} to list your server`,
		},
	];
}
