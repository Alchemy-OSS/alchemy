import { describe, expect, test } from "bun:test";

import { GAME_LIST } from "./games";
import {
	DEFAULT_STEAM_UPDATE_POLICY,
	DEFAULT_WARN_MESSAGE,
	effectiveBranch,
	STEAM_UPDATE_POLICIES,
	STEAM_UPDATE_PROFILES,
	SteamBranchSchema,
	type SteamUpdateProfile,
	steamDetectionSupported,
	steamPolicySettings,
	steamSettingsProblem,
	steamUpdateEnv,
	steamUpdateProfile,
	steamUpdatesDto,
	steamWarningText,
	supportsSteamUpdates,
	UpdateSteamSettingsInputSchema,
	WarnMessageSchema,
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
			detection: {
				detectedAt: null,
				installedVersion: null,
				lastCheckedAt: null,
				latestVersion: null,
				scheduledFor: null,
				supported: true,
				updateAvailable: false,
			},
			settings: {
				autoUpdate: true,
				backInMinutes: null,
				branch: "beta",
				maxDelayMinutes: 15,
				policy: "empty_or_delay",
				warnAtMinutes: [10, 5, 1],
				warnMessage: DEFAULT_WARN_MESSAGE,
			},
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

describe("update policies (#93)", () => {
	test("five policies, the default waits for empty or 15 minutes", () => {
		expect(STEAM_UPDATE_POLICIES).toEqual([
			"immediate",
			"when_empty",
			"map_change",
			"empty_or_delay",
			"manual",
		]);
		expect(DEFAULT_STEAM_UPDATE_POLICY).toBe("empty_or_delay");
		expect(steamPolicySettings(null)).toEqual({
			backInMinutes: null,
			maxDelayMinutes: 15,
			policy: "empty_or_delay",
			warnAtMinutes: [10, 5, 1],
			warnMessage: DEFAULT_WARN_MESSAGE,
		});
	});

	test("stored values are used, invalid ones fall back to defaults", () => {
		expect(
			steamPolicySettings({
				backInMinutes: 3,
				maxDelayMinutes: 30,
				policy: "when_empty",
				warnAtMinutes: [1, 5, 5],
				warnMessage: "Update in {minutes}m",
			})
		).toEqual({
			backInMinutes: 3,
			maxDelayMinutes: 30,
			policy: "when_empty",
			warnAtMinutes: [5, 1],
			warnMessage: "Update in {minutes}m",
		});
		const bad = steamPolicySettings({
			backInMinutes: 0,
			maxDelayMinutes: 999,
			policy: "never" as never,
			warnAtMinutes: [0],
			warnMessage: "x;quit",
		});
		expect(bad.policy).toBe("empty_or_delay");
		expect(bad.maxDelayMinutes).toBe(15);
		expect(bad.warnAtMinutes).toEqual([10, 5, 1]);
		expect(bad.warnMessage).toBe(DEFAULT_WARN_MESSAGE);
		expect(bad.backInMinutes).toBeNull();
	});

	test("warning text fills minutes and adds the back-in line to the last one", () => {
		const settings = steamPolicySettings({ backInMinutes: 4 });
		expect(steamWarningText(settings, 5, false)).toBe(
			"Server restarts for a game update in 5 min."
		);
		expect(steamWarningText(settings, 1, true)).toBe(
			"Server restarts for a game update in 1 min. Back in about 4 min."
		);
		expect(steamWarningText(steamPolicySettings(null), 1, true)).toBe(
			"Server restarts for a game update in 1 min."
		);
	});

	test("warning messages cannot carry a second console command", () => {
		for (const bad of ['a"; quit', "a;quit", "line\nquit", "x".repeat(201)]) {
			expect(WarnMessageSchema.safeParse(bad).success).toBe(false);
		}
		expect(WarnMessageSchema.parse(" Back soon, {minutes} min ")).toBe(
			"Back soon, {minutes} min"
		);
	});

	test("input takes the policy fields alone and checks their ranges", () => {
		expect(
			UpdateSteamSettingsInputSchema.safeParse({ policy: "manual" }).success
		).toBe(true);
		expect(
			UpdateSteamSettingsInputSchema.safeParse({ backInMinutes: null }).success
		).toBe(true);
		for (const bad of [
			{ maxDelayMinutes: 0 },
			{ maxDelayMinutes: 241 },
			{ maxDelayMinutes: 1.5 },
			{ warnAtMinutes: [61] },
			{ warnAtMinutes: [1, 2, 3, 4, 5, 6, 7] },
			{ backInMinutes: 61 },
			{ policy: "later" },
		]) {
			expect(UpdateSteamSettingsInputSchema.safeParse(bad).success).toBe(false);
		}
	});

	test("TF2 and CS2 are checked with Steam, L4D2 by its console only", () => {
		expect(profileOf("tf2").versionCheck).toEqual({
			appId: 440,
			file: "tf/steam.inf",
		});
		expect(profileOf("cs2").versionCheck?.appId).toBe(730);
		expect(profileOf("l4d2").versionCheck).toBeUndefined();
		expect(steamDetectionSupported(profileOf("l4d2"))).toBe(true);
		expect(steamDetectionSupported(profileOf("palworld"))).toBe(false);
	});

	test("the detection view reads the stored state", () => {
		const tf2 = profileOf("tf2");
		const found = steamUpdatesDto(tf2, {
			detected: {
				detectedAt: REQUESTED,
				installedVersion: "100",
				latestVersion: "101",
			},
			installedVersion: "100",
			lastCheckedAt: REQUESTED,
			scheduledFor: REQUESTED,
		}).detection;
		expect(found).toEqual({
			detectedAt: REQUESTED,
			installedVersion: "100",
			lastCheckedAt: REQUESTED,
			latestVersion: "101",
			scheduledFor: REQUESTED,
			supported: true,
			updateAvailable: true,
		});
		const current = steamUpdatesDto(tf2, {
			installedVersion: "101",
			lastCheckedAt: REQUESTED,
		}).detection;
		expect(current.latestVersion).toBe("101");
		expect(current.updateAvailable).toBe(false);
		expect(
			steamUpdatesDto(profileOf("palworld"), null).detection.supported
		).toBe(false);
	});
});
