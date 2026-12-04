import { z } from "zod";

import type { GameDefinition } from "./games";

/**
 * Game EULAs (v5 B7): the licence a game's container needs accepted, the
 * Minecraft EULA and disclaimer, and when the accepted EULA env may be sent.
 * `GameDefinition.eula` holds a game's own {@link GameEula}.
 */

export const GameEulaSchema = z.object({
	/** Env var the container reads, e.g. "EULA". */
	envKey: z.string(),
	/** Value that signals acceptance, e.g. "TRUE". */
	envValue: z.string(),
	name: z.string(),
	url: z.string().url(),
});
export type GameEula = z.infer<typeof GameEulaSchema>;

/** The Minecraft EULA (both editions). */
export const MINECRAFT_EULA: GameEula = {
	envKey: "EULA",
	envValue: "TRUE",
	name: "Minecraft End User License Agreement",
	url: "https://aka.ms/MinecraftEULA",
};

/** Mojang's required disclaimer for Minecraft-related services (B7). */
export const MINECRAFT_DISCLAIMER =
	"NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.";

/** Whether creating or (re)starting a server of this game needs EULA acceptance (B7). */
export function gameRequiresEula(game: Pick<GameDefinition, "eula">): boolean {
	return game.eula !== undefined;
}

/**
 * Whether the runtime config may carry the EULA env (B7): the game has
 * none, the operator accepted it, or the server predates v5 and has not
 * been restarted or redeployed by a user since (`legacy`; those actions
 * are refused with 409 `eula_required` until accepted).
 */
export function eulaEnvAllowed(
	game: Pick<GameDefinition, "eula">,
	server: { eulaAcceptedAt: Date | string | null | undefined; legacy: boolean }
): boolean {
	return (
		game.eula === undefined ||
		(server.eulaAcceptedAt !== null && server.eulaAcceptedAt !== undefined) ||
		server.legacy
	);
}
