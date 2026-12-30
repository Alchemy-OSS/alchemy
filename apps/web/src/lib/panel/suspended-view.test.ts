import { describe, expect, test } from "bun:test";
import type { GameServerDto } from "@alchemy/shared/api";

import { gameServer } from "../testing/game-server";
import { suspendedKind } from "./suspended-view";

const billing = (
	mode: GameServerDto["billing"]["mode"]
): GameServerDto["billing"] => ({
	currentPeriodEnd: null,
	mode,
	subscriptionId: null,
});

const suspended = (partial: Partial<GameServerDto> = {}) =>
	gameServer({
		billing: billing("subscription"),
		status: "suspended",
		...partial,
	});

describe("suspendedKind (#166)", () => {
	test("whoever manages billing completes the payment", () => {
		expect(suspendedKind(suspended(), true)).toBe("pay");
		expect(suspendedKind(suspended({ billing: billing("usage") }), true)).toBe(
			"pay"
		);
	});

	test("a member is told that the owner has to pay", () => {
		expect(suspendedKind(suspended(), false)).toBe("owner-pays");
	});

	test("an extra server follows its main server and has no payment", () => {
		const extra = suspended({ billing: billing("free") });
		expect(suspendedKind(extra, true)).toBe("extra");
		expect(suspendedKind(extra, false)).toBe("extra");
	});

	test("nobody pays for a complimentary server", () => {
		const complimentary = { note: null } as unknown as NonNullable<
			GameServerDto["complimentary"]
		>;
		for (const mode of ["free", "subscription"] as const) {
			expect(
				suspendedKind(
					suspended({ billing: billing(mode), complimentary }),
					true
				)
			).toBe("complimentary");
		}
	});
});
