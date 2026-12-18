import { describe, expect, test } from "bun:test";
import { fillGeneratedSecrets } from "@alchemy/db/variables";
import { GAMES } from "@alchemy/shared/games";

import { buildRuntimeConfig } from "../src/lib/runtime-config";

/**
 * #88: an adopted server's files belong to the owner its adoption names;
 * without one the agent is never told the game's default owner (which on a
 * machine Alchemy did not create may be another user).
 */

const SECRET = "s".repeat(32);

const tf2 = (adopted: Record<string, unknown> | null) => ({
	_id: { toString: () => "507f1f77bcf86cd799439011" },
	adopted: adopted as never,
	desiredState: "running" as const,
	gameId: "tf2" as const,
	localPort: null,
	planId: GAMES.tf2.recommendedPlan,
	variables: new Map(
		Object.entries(fillGeneratedSecrets(GAMES.tf2, {}).variables)
	),
});

const ADOPTION = { at: new Date(), by: "ops", unit: "tf2.service" };

describe("adopted server file owner", () => {
	test("is the owner the adoption names", () => {
		const config = buildRuntimeConfig(
			tf2({ ...ADOPTION, fileOwner: "1001:1001" }),
			{ secret: SECRET }
		);
		expect(config.fileOwner).toBe("1001:1001");
	});

	test("is empty, not the game's default, when the adoption names none", () => {
		expect(GAMES.tf2.fileOwner).toBe("1000:1000");
		const config = buildRuntimeConfig(tf2(ADOPTION), { secret: SECRET });
		expect(config.fileOwner).toBe("");
	});

	test("stays the game's own owner on a server Alchemy created", () => {
		const config = buildRuntimeConfig(tf2(null), { secret: SECRET });
		expect(config.fileOwner).toBe(GAMES.tf2.fileOwner);
	});
});
