/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { CreateScheduleInputSchema } from "@alchemy/shared/schedules";
import {
	EMPTY_PROGRESS,
	gettingStartedSteps,
	parseProgress,
	showGettingStarted,
	updateProgress,
} from "./getting-started";
import { jobActionLabel } from "./jobs";
import {
	formatHour,
	hasEnoughSamples,
	hasQuietHoursSchedules,
	latestValue,
	metricsRefetchInterval,
	parseMetricsRange,
	quietHoursSchedules,
	seriesLine,
	seriesPeak,
} from "./metrics";
import { stepSummary } from "./schedule-steps";

describe("getting started (U8)", () => {
	const fresh = {
		backups: 0,
		playersOnline: null,
		progress: EMPTY_PROGRESS,
		schedules: 0,
		server: { powerState: null, status: "provisioning" as const },
	};

	test("checks steps off from live data and remembered progress", () => {
		expect(gettingStartedSteps(fresh).filter((s) => s.done)).toEqual([]);
		const steps = gettingStartedSteps({
			...fresh,
			backups: 1,
			playersOnline: 2,
			server: { powerState: "running", status: "active" },
		});
		expect(steps.filter((s) => !s.done).map((s) => s.id)).toEqual(["schedule"]);
		const remembered = gettingStartedSteps({
			...fresh,
			progress: { ...EMPTY_PROGRESS, copied: true, started: true },
			server: { powerState: "stopped", status: "active" },
		});
		expect(remembered.filter((s) => s.done).map((s) => s.id)).toEqual([
			"deployed",
			"started",
			"address",
		]);
		expect(steps).toHaveLength(6);
	});

	test("hidden once dismissed or complete", () => {
		const steps = gettingStartedSteps(fresh);
		expect(showGettingStarted(steps, EMPTY_PROGRESS)).toBe(true);
		expect(
			showGettingStarted(steps, { ...EMPTY_PROGRESS, dismissed: true })
		).toBe(false);
		expect(
			showGettingStarted(
				steps.map((s) => ({ ...s, done: true })),
				EMPTY_PROGRESS
			)
		).toBe(false);
	});

	test("progress parsing and change detection", () => {
		expect(parseProgress("not json")).toEqual(EMPTY_PROGRESS);
		expect(parseProgress('{"joined":true,"x":1}').joined).toBe(true);
		const same = updateProgress(EMPTY_PROGRESS, { joined: false });
		expect(same).toBe(EMPTY_PROGRESS);
		expect(updateProgress(EMPTY_PROGRESS, { joined: true }).joined).toBe(true);
	});
});

describe("metrics (F11)", () => {
	test("range from the URL with a safe default", () => {
		expect(parseMetricsRange("7d")).toBe("7d");
		expect(parseMetricsRange("2y")).toBe("24h");
		expect(parseMetricsRange(null)).toBe("24h");
	});

	test("refetch interval follows the bucket size, bounded", () => {
		expect(metricsRefetchInterval("1h")).toBe(60_000);
		expect(metricsRefetchInterval("24h")).toBe(5 * 60_000);
		expect(metricsRefetchInterval("30d")).toBe(15 * 60_000);
	});

	test("series lines keep gaps, peak and latest skip nulls", () => {
		const points = [
			{ avg: 1, max: 3, t: "a" },
			{ avg: null, max: null, t: "b" },
			{ avg: 2, max: 5, t: "c" },
			{ avg: null, max: null, t: "d" },
		];
		expect(seriesLine(points, "avg")).toEqual([1, null, 2, null]);
		expect(seriesPeak(points)).toBe(5);
		expect(latestValue(points)).toBe(2);
		expect(latestValue(undefined)).toBeNull();
		expect(hasEnoughSamples(2)).toBe(false);
		expect(hasEnoughSamples(3)).toBe(true);
	});

	test("quiet hours become a valid schedule pair", () => {
		const pair = quietHoursSchedules({
			endHour: 9,
			hours: 7,
			startHour: 2,
			timezone: "Europe/Berlin",
		});
		for (const schedule of pair) {
			expect(CreateScheduleInputSchema.safeParse(schedule).success).toBe(true);
		}
		expect(pair[0].cron).toBe("0 2 * * *");
		expect(pair[0].steps).toEqual([{ type: "hibernate" }]);
		expect(pair[1].steps).toEqual([{ type: "wake" }]);
		expect(hasQuietHoursSchedules([{ name: pair[1].name }])).toBe(false);
		expect(
			hasQuietHoursSchedules([{ name: pair[0].name }, { name: pair[1].name }])
		).toBe(true);
		expect(hasQuietHoursSchedules([{ name: "Nightly restart" }])).toBe(false);
		expect(formatHour(26)).toBe("02:00");
	});
});

describe("labels", () => {
	test("network redeploys read as network updates", () => {
		expect(jobActionLabel({ action: "redeploy", scope: "network" })).toBe(
			"Network update"
		);
		expect(jobActionLabel({ action: "redeploy" })).toBe("Redeploy");
	});

	test("offsite backup steps say so", () => {
		expect(
			stepSummary({ nameTemplate: "Nightly", offsite: true, type: "backup" })
		).toBe('Back up as "Nightly" (+ offsite)');
	});
});
