import { describe, expect, test } from "bun:test";

import { ADOPTED_SERVER_CODE } from "../src/lib/adopted";
import { ApiHttpError } from "../src/lib/errors";
import { assertReinstallAllowed } from "../src/services/game-ops";

/**
 * #89 N4: a reinstall (the reinstall action or a modpack install) is refused
 * on an adopted server by the API itself, not only by its agent. An adopted
 * server is never under the starts pause, so the start rules alone let it
 * through.
 */
const accepted = { acceptedAt: new Date() } as never;
const base = {
	complimentary: null,
	eula: accepted,
	gameId: "minecraft-java",
	powerState: "stopped",
} as const;

const deps = (startsPaused: boolean) =>
	({ config: { startsPaused } }) as unknown as Parameters<
		typeof assertReinstallAllowed
	>[0];

function codeOf(run: () => void): string | null {
	try {
		run();
		return null;
	} catch (error) {
		expect(error).toBeInstanceOf(ApiHttpError);
		return (error as ApiHttpError).code;
	}
}

describe("assertReinstallAllowed", () => {
	test("an adopted server is refused with 409 adopted_server", () => {
		const adopted = { ...base, adopted: { at: new Date() } };
		expect(codeOf(() => assertReinstallAllowed(deps(false), adopted))).toBe(
			ADOPTED_SERVER_CODE
		);
		expect(codeOf(() => assertReinstallAllowed(deps(true), adopted))).toBe(
			ADOPTED_SERVER_CODE
		);
	});

	test("a platform server keeps the start rules", () => {
		expect(codeOf(() => assertReinstallAllowed(deps(false), base))).toBeNull();
		expect(codeOf(() => assertReinstallAllowed(deps(true), base))).toBe(
			"starts_paused"
		);
	});
});
