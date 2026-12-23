import { describe, expect, test } from "bun:test";

import {
	STEAM_UPDATE_PROFILES,
	type SteamUpdateSettings,
	type SteamUpdatesDto,
	steamUpdatesDto,
} from "@alchemy/shared/steam-updates";

import { STEP_TYPES, stepOffered } from "./schedule-steps";
import {
	branchChanged,
	checkedAgo,
	checkPolicyDraft,
	consoleSafe,
	detectionStatusText,
	fileCheckText,
	formatWarnMinutes,
	POLICY_OPTIONS,
	parseMinutes,
	parseWarnMinutes,
	pendingText,
	policyDraft,
	policyLabel,
	policyWarns,
	type SteamUpdateDetection,
	serverAsleep,
	switchBranchValue,
	updateNowMessage,
	updateScheduleText,
	warnPreview,
	whenText,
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

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const minutesBefore = (minutes: number) =>
	new Date(NOW - minutes * 60_000).toISOString();

function detection(
	overrides: Partial<SteamUpdateDetection> = {}
): SteamUpdateDetection {
	return {
		detectedAt: null,
		installedVersion: "9420337",
		lastCheckedAt: minutesBefore(3),
		latestVersion: "9420337",
		scheduledFor: null,
		supported: true,
		updateAvailable: false,
		...overrides,
	};
}

const FOUND_AT = /^Update available: 9420337 → 9431210, found at \d\d:\d\d$/;
const SCHEDULED_AT = /^Update scheduled for \d\d:\d\d$/;

const SAVED: SteamUpdatesDto["settings"] = {
	autoUpdate: true,
	backInMinutes: null,
	branch: "",
	maxDelayMinutes: 15,
	policy: "empty_or_delay",
	warnAtMinutes: [10, 5, 1],
	warnMessage: "Server restarts for a game update in {minutes} min.",
};

function saved(): SteamUpdatesDto["settings"] {
	return { ...SAVED, warnAtMinutes: [...SAVED.warnAtMinutes] };
}

describe("game update status line", () => {
	test("is hidden for a game without an update check", () => {
		expect(
			detectionStatusText(detection({ supported: false }), "UTC", NOW)
		).toBeNull();
	});

	test("says up to date with the version and when it was checked", () => {
		expect(detectionStatusText(detection(), "UTC", NOW)).toBe(
			"Up to date (version 9420337, checked 3 min ago)"
		);
		expect(
			detectionStatusText(detection({ installedVersion: null }), "UTC", NOW)
		).toBe("Up to date (checked 3 min ago)");
	});

	test("says not checked yet before the first check", () => {
		expect(
			detectionStatusText(detection({ lastCheckedAt: null }), "UTC", NOW)
		).toBe("Not checked yet");
	});

	test("names both versions of an update and when it was found", () => {
		const text = detectionStatusText(
			detection({
				detectedAt: minutesBefore(30),
				latestVersion: "9431210",
				updateAvailable: true,
			}),
			"UTC",
			NOW
		);
		expect(text).toMatch(FOUND_AT);
		expect(
			detectionStatusText(
				detection({ latestVersion: null, updateAvailable: true }),
				"UTC",
				NOW
			)
		).toBe("Update available (installed: 9420337)");
	});

	test("a planned update shows its time", () => {
		expect(
			detectionStatusText(
				detection({
					scheduledFor: new Date(NOW + 10 * 60_000).toISOString(),
					updateAvailable: true,
				}),
				"UTC",
				NOW
			)
		).toMatch(SCHEDULED_AT);
	});

	test("times are on the reader's clock", () => {
		const today = "2026-12-19T13:05:00.000Z";
		expect(whenText(today, "Asia/Singapore", NOW)).toBe("21:05");
		expect(whenText(today, "America/New_York", NOW)).toBe("08:05");
		const later = "2026-12-24T20:00:00.000Z";
		expect(whenText(later, "Asia/Singapore", NOW)).toContain("Dec 25, 2026");
		expect(whenText(later, "America/New_York", NOW)).toContain("Dec 24, 2026");
	});

	test("ages read in minutes, hours and days", () => {
		expect(checkedAgo(minutesBefore(0), NOW)).toBe("just now");
		expect(checkedAgo(minutesBefore(59), NOW)).toBe("59 min ago");
		expect(checkedAgo(minutesBefore(125), NOW)).toBe("2 h ago");
		expect(checkedAgo(minutesBefore(60 * 24), NOW)).toBe("1 day ago");
		expect(checkedAgo(minutesBefore(60 * 72), NOW)).toBe("3 days ago");
	});
});

describe("update policy picker", () => {
	test("offers the five policies, delay one with its minutes", () => {
		expect(POLICY_OPTIONS).toEqual([
			"immediate",
			"when_empty",
			"map_change",
			"empty_or_delay",
			"manual",
		]);
		expect(policyLabel("empty_or_delay", 15)).toBe(
			"When empty, or after 15 min at the latest"
		);
		expect(policyLabel("manual")).toBe("Manual only (you press Update now)");
	});

	test("only Manual skips the warnings", () => {
		expect(policyWarns("manual")).toBe(false);
		expect(policyWarns("immediate")).toBe(true);
		expect(policyWarns("empty_or_delay")).toBe(true);
	});
});

describe("warning minutes", () => {
	test("reads commas or spaces, largest first, without repeats", () => {
		expect(parseWarnMinutes("1, 10 5,5")).toEqual({
			minutes: [10, 5, 1],
			ok: true,
		});
		expect(parseWarnMinutes("  ")).toEqual({ minutes: [], ok: true });
		expect(formatWarnMinutes([10, 5, 1])).toBe("10, 5, 1");
	});

	test("refuses anything outside 1 to 60 or more than 6", () => {
		expect(parseWarnMinutes("0").ok).toBe(false);
		expect(parseWarnMinutes("61").ok).toBe(false);
		expect(parseWarnMinutes("2.5").ok).toBe(false);
		expect(parseWarnMinutes("ten").ok).toBe(false);
		expect(parseWarnMinutes("1 2 3 4 5 6").ok).toBe(true);
		expect(parseWarnMinutes("1 2 3 4 5 6 7")).toEqual({
			error: "At most 6 warnings.",
			ok: false,
		});
	});

	test("number fields take whole minutes in range only", () => {
		expect(parseMinutes("15", 1, 240)).toBe(15);
		expect(parseMinutes(" 240 ", 1, 240)).toBe(240);
		expect(parseMinutes("241", 1, 240)).toBeNull();
		expect(parseMinutes("", 1, 60)).toBeNull();
		expect(parseMinutes("-3", 1, 60)).toBeNull();
	});

	test("the preview fills in each time, the last one with the back in line", () => {
		expect(
			warnPreview("Restart in {minutes} min, {minutes}!", [10, 5], 3)
		).toEqual([
			{ minutes: 10, text: "Restart in 10 min, 10!" },
			{ minutes: 5, text: "Restart in 5 min, 5! Back in about 3 min." },
		]);
		expect(warnPreview("Restart in {minutes} min", [1], null)).toEqual([
			{ minutes: 1, text: "Restart in 1 min" },
		]);
		expect(warnPreview("Restart in {minutes} min", [], 3)).toEqual([]);
	});

	test("the message must be safe for a game console line", () => {
		expect(consoleSafe("Restart in {minutes} min, sorry!")).toBe(true);
		expect(consoleSafe('Say "hi"')).toBe(false);
		expect(consoleSafe("a; quit")).toBe(false);
		expect(consoleSafe("two\nlines")).toBe(false);
		const draft = { ...policyDraft(saved()), message: "bye; quit" };
		expect(checkPolicyDraft(draft, saved()).errors.message).toContain(";");
	});
});

describe("update policy form", () => {
	test("an untouched form changes nothing", () => {
		const check = checkPolicyDraft(policyDraft(saved()), saved());
		expect(check).toEqual({ errors: {}, patch: {} });
	});

	test("sends only what changed", () => {
		const draft = {
			...policyDraft(saved()),
			backIn: "3",
			delay: "30",
			warnAt: "5, 15",
		};
		expect(checkPolicyDraft(draft, saved()).patch).toEqual({
			backInMinutes: 3,
			maxDelayMinutes: 30,
			warnAtMinutes: [15, 5],
		});
		const cleared = checkPolicyDraft(policyDraft(saved()), {
			...saved(),
			backInMinutes: 4,
		});
		expect(cleared.patch).toEqual({ backInMinutes: null });
	});

	test("reports bad fields and leaves hidden ones alone", () => {
		const bad = {
			...policyDraft(saved()),
			backIn: "90",
			delay: "0",
			message: " ",
			warnAt: "70",
		};
		expect(Object.keys(checkPolicyDraft(bad, saved()).errors).sort()).toEqual([
			"backIn",
			"delay",
			"message",
			"warnAt",
		]);
		const manual = checkPolicyDraft({ ...bad, policy: "manual" }, saved());
		expect(manual).toEqual({ errors: {}, patch: { policy: "manual" } });
	});
});
