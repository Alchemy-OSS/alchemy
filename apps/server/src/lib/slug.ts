import { randomInt } from "node:crypto";

import { GAME_SLUG_PREFIX } from "@alchemy/shared/domains";
import type { GameId } from "@alchemy/shared/games";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** DNS-safe unique-ish slug, e.g. "mc-k3j9x2a1" (matches `^[a-z0-9-]{3,40}$`). */
export function generateSlug(gameId: GameId, length = 8): string {
	let suffix = "";
	for (let i = 0; i < length; i += 1) {
		// randomInt is uniform over the alphabet (a byte modulo 36 is not).
		suffix += ALPHABET[randomInt(ALPHABET.length)];
	}
	return `${GAME_SLUG_PREFIX[gameId]}-${suffix}`;
}
