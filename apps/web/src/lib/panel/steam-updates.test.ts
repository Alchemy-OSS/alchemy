import { describe, expect, test } from "bun:test";

import {
	STEAM_UPDATE_PROFILES,
	type SteamUpdateSettings,
	steamUpdatesDto,
} from "@alchemy/shared/steam-updates";

import { STEP_TYPES, stepOffered } from "./schedule-steps";
import {
	branchChanged,
	fileCheckText,
	pendingText,
	serverAsleep,
	switchBranchValue,
	updateNowMessage,
	updateScheduleText,
} from "./steam-updates";

function dtoFor(gameId: string, settings: SteamUpdateSettings = {}) {
	const profile = STEAM_UPDATE_PROFILES[gameId];
	if (!profile) {
		throw new Error(`no profile for ${gameId}`);
	}
	return steamUpdatesDto(profile, settings);
}

describe("game updates card copy", () => {
	test("says whether the owner can stop updates on start", () => {
		expect(updateScheduleText(dtoFor("tf2"))).toContain("cannot turn this off");
		expect(updateScheduleText(dtoFor("palworld"))).toContain(
			"every time the server starts or wakes"
		);
		expect(
			updateScheduleText(dtoFor("palworld", { autoUpdate: false }))
		).toContain("only updates when you press Update now");
	});

	test("only promises a file check the image can do", () => {
		expect(fileCheckText(dtoFor("cs2"))).toContain("checks every game file");
		expect(fileCheckText(dtoFor("tf2"))).toContain("cannot check the files");
	});

	test("tells the owner when the update runs", () => {
		expect(
			updateNowMessage({ restarting: true, validates: true }, false)
		).toContain("Restarting");
		expect(
			updateNowMessage({ restarting: false, validates: false }, true)
		).toContain("wakes");
		expect(
			updateNowMessage({ restarting: false, validates: false }, false)
		).toContain("next time it starts");
		expect(pendingText(true)).toContain("wakes");
	});

	test("uses sleep words, never hibernate", () => {
		const texts = [
			updateScheduleText(dtoFor("cs2")),
			updateNowMessage({ restarting: false, validates: false }, true),
			pendingText(true),
			...STEP_TYPES.filter((s) => s.type === "steam_update").map(
				(s) => s.description
			),
		];
		for (const text of texts) {
			expect(text.toLowerCase()).not.toContain("hibernat");
		}
	});
});

describe("game updates card rules", () => {
	test("an asleep or falling asleep server waits for its wake", () => {
		expect(serverAsleep({ status: "hibernated" })).toBe(true);
		expect(serverAsleep({ status: "hibernating" })).toBe(true);
		expect(serverAsleep({ status: "active" })).toBe(false);
	});

	test("a switch branch saves its own name or the normal version", () => {
		const beta = { branch: "experimental", kind: "switch" } as const;
		expect(switchBranchValue(beta, true)).toBe("experimental");
		expect(switchBranchValue(beta, false)).toBe("");
	});

	test("spaces alone do not count as a branch change", () => {
		expect(branchChanged("beta", " beta ")).toBe(false);
		expect(branchChanged("", "beta")).toBe(true);
	});

	test("the Update game step is offered only for games with Steam controls", () => {
		expect(stepOffered("steam_update", "cs2")).toBe(true);
		expect(stepOffered("steam_update", "minecraft-java")).toBe(false);
		expect(stepOffered("power", "minecraft-java")).toBe(true);
	});
});
