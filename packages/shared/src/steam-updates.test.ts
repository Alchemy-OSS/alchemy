import { describe, expect, test } from "bun:test";

import { GAME_LIST } from "./games";
import {
	effectiveBranch,
	STEAM_UPDATE_PROFILES,
	SteamBranchSchema,
	type SteamUpdateProfile,
	steamSettingsProblem,
	steamUpdateEnv,
	steamUpdateProfile,
	steamUpdatesDto,
	supportsSteamUpdates,
	UpdateSteamSettingsInputSchema,
} from "./steam-updates";

const REQUESTED = "2026-12-01T10:00:00.000Z";

/** The profile of a game that has one; throws so a missing row fails loudly. */
function profileOf(gameId: string): SteamUpdateProfile {
	const found = steamUpdateProfile(gameId);
	if (!found) {
		throw new Error(`no Steam update profile for ${gameId}`);
	}
	return found;
}

describe("steam update profiles", () => {
	test("CS2 and TF2 have controls, Minecraft does not", () => {
		expect(supportsSteamUpdates("cs2")).toBe(true);
		expect(supportsSteamUpdates("tf2")).toBe(true);
		expect(supportsSteamUpdates("minecraft")).toBe(false);
		expect(steamUpdateProfile("minecraft")).toBeNull();
	});

	test("lookups ignore inherited object keys", () => {
		expect(steamUpdateProfile("constructor")).toBeNull();
		expect(steamUpdateProfile("__proto__")).toBeNull();
	});

	test("every catalog game with a profile keeps its env keys free of user variables", () => {
		for (const game of GAME_LIST) {
			const profile = steamUpdateProfile(game.id);
			if (!profile) {
				continue;
			}
			const userKeys = new Set(game.variables.map((v) => v.key));
			const controlled = [
				profile.autoUpdate?.env,
				profile.beta?.env,
				profile.validateEnv?.env,
			].filter((key): key is string => Boolean(key));
			for (const key of controlled) {
				expect(userKeys.has(key)).toBe(false);
			}
		}
	});

	test("a profile that validates once names the variable it sets", () => {
		for (const entry of Object.values(STEAM_UPDATE_PROFILES)) {
			expect(entry.validate === "once").toBe(entry.validateEnv !== undefined);
		}
	});
});

describe("steamUpdateEnv", () => {
	test("adds nothing for a server that never used the controls", () => {
		expect(steamUpdateEnv("cs2", undefined)).toEqual({});
		expect(steamUpdateEnv("cs2", {})).toEqual({});
		expect(steamUpdateEnv("palworld", { autoUpdate: true })).toEqual({});
	});

	test("adds nothing for a game without a profile", () => {
		expect(
			steamUpdateEnv("minecraft", {
				branch: "beta",
				updateRequestedAt: REQUESTED,
			})
		).toEqual({});
	});

	test("CS2 checks files only while an update is pending", () => {
		expect(steamUpdateEnv("cs2", { updateRequestedAt: REQUESTED })).toEqual({
			STEAMAPPVALIDATE: "1",
		});
		expect(steamUpdateEnv("cs2", { updateRequestedAt: null })).toEqual({});
	});

	test("CS2 passes a branch name and treats public as the default", () => {
		expect(steamUpdateEnv("cs2", { branch: "beta_test" })).toEqual({
			STEAMAPPVERSION: "beta_test",
		});
		expect(steamUpdateEnv("cs2", { branch: "public" })).toEqual({});
	});

	test("turning auto update off sets the image's skip value", () => {
		expect(steamUpdateEnv("palworld", { autoUpdate: false })).toEqual({
			UPDATE_ON_BOOT: "false",
		});
		expect(steamUpdateEnv("rust", { autoUpdate: false })).toEqual({
			RUST_START_MODE: "2",
		});
		expect(steamUpdateEnv("satisfactory", { autoUpdate: false })).toEqual({
			SKIPUPDATE: "true",
		});
	});

	test("a pending update overrides auto update off for that start", () => {
		expect(
			steamUpdateEnv("palworld", {
				autoUpdate: false,
				updateRequestedAt: REQUESTED,
			})
		).toEqual({});
	});

	test("an image that cannot skip the update ignores auto update off", () => {
		expect(steamUpdateEnv("cs2", { autoUpdate: false })).toEqual({});
		expect(steamUpdateEnv("tf2", { autoUpdate: false })).toEqual({});
	});

	test("Rust gets the beta prefix the image expects", () => {
		expect(steamUpdateEnv("rust", { branch: "staging" })).toEqual({
			RUST_BRANCH: "-beta staging",
		});
	});

	test("a switch branch only turns on for its own name", () => {
		expect(steamUpdateEnv("valheim", { branch: "public-test" })).toEqual({
			PUBLIC_TEST: "true",
		});
		expect(steamUpdateEnv("valheim", { branch: "other" })).toEqual({});
	});

	test("TF2 has no branch variable, so a stored branch adds nothing", () => {
		expect(steamUpdateEnv("tf2", { branch: "prerelease" })).toEqual({});
	});
});

describe("effectiveBranch", () => {
	test("trims and drops unknown switch branches", () => {
		const cs2 = profileOf("cs2");
		const valheim = profileOf("valheim");
		expect(effectiveBranch(cs2, "  beta  ")).toBe("beta");
		expect(effectiveBranch(cs2, undefined)).toBe("");
		expect(effectiveBranch(valheim, "beta")).toBe("");
	});
});

describe("steamUpdatesDto", () => {
	test("describes what the panel may offer and the stored state", () => {
		const cs2 = profileOf("cs2");
		expect(
			steamUpdatesDto(cs2, { branch: "beta", updateRequestedAt: REQUESTED })
		).toEqual({
			autoUpdateSwitch: false,
			beta: { kind: "name", publicName: "public" },
			settings: { autoUpdate: true, branch: "beta" },
			updatePending: true,
			updateRequestedAt: REQUESTED,
			validate: "once",
		});
	});

	test("reads auto update as on unless the image can skip and the owner turned it off", () => {
		const palworld = profileOf("palworld");
		const tf2 = profileOf("tf2");
		const off = steamUpdatesDto(palworld, { autoUpdate: false });
		expect(off.settings.autoUpdate).toBe(false);
		expect(off.autoUpdateSwitch).toBe(true);
		expect(off.beta).toEqual({ branch: "insiderprogram", kind: "switch" });
		expect(
			steamUpdatesDto(tf2, { autoUpdate: false }).settings.autoUpdate
		).toBe(true);
		expect(steamUpdatesDto(tf2, null)).toMatchObject({
			beta: null,
			updatePending: false,
			updateRequestedAt: null,
		});
	});
});

describe("settings input", () => {
	test("refuses an empty change", () => {
		expect(UpdateSteamSettingsInputSchema.safeParse({}).success).toBe(false);
	});

	test("refuses branch names that could break the image's shell line", () => {
		for (const bad of ["beta; rm -rf /", "-beta", "a b", "x".repeat(65)]) {
			expect(SteamBranchSchema.safeParse(bad).success).toBe(false);
		}
		expect(SteamBranchSchema.parse(" beta_2.1-rc ")).toBe("beta_2.1-rc");
		expect(SteamBranchSchema.parse("")).toBe("");
	});

	test("explains what an image cannot do", () => {
		const cs2 = profileOf("cs2");
		const tf2 = profileOf("tf2");
		const satisfactory = profileOf("satisfactory");
		expect(steamSettingsProblem(cs2, { autoUpdate: false })).toContain(
			"always updates"
		);
		expect(steamSettingsProblem(tf2, { branch: "prerelease" })).toContain(
			"cannot switch"
		);
		expect(steamSettingsProblem(satisfactory, { branch: "beta" })).toContain(
			'"experimental"'
		);
	});

	test("allows what the image supports, and going back to public anywhere", () => {
		const cs2 = profileOf("cs2");
		const tf2 = profileOf("tf2");
		const satisfactory = profileOf("satisfactory");
		expect(steamSettingsProblem(cs2, { branch: "beta" })).toBeNull();
		expect(steamSettingsProblem(cs2, { autoUpdate: true })).toBeNull();
		expect(steamSettingsProblem(tf2, { branch: "" })).toBeNull();
		expect(
			steamSettingsProblem(satisfactory, {
				autoUpdate: false,
				branch: "experimental",
			})
		).toBeNull();
	});
});
