/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { MetricsResponse } from "@alchemy/shared/metrics";

import { gameServer } from "../testing/game-server";
import { tabPrefetchPlan } from "./prefetch";
import { panelKeys } from "./queries";

const QUIET_WINDOW = {
	endHour: 7,
	hours: 6,
	startHour: 1,
	timezone: "Asia/Singapore",
};

function metricsAnswer(
	hibernateSchedule: typeof QUIET_WINDOW | null
): Pick<MetricsResponse, "insights"> {
	return { insights: { hibernateSchedule, upgrade: null } };
}

/** The Overview plan's metrics entry, then what it loads after the answer. */
function afterMetrics(
	server: ReturnType<typeof gameServer> | undefined,
	answer: unknown
) {
	const metricsKey = panelKeys.metrics("s1", "24h").join("/");
	const metrics = tabPrefetchPlan("", "s1", server).find(
		(entry) => entry.queryKey.join("/") === metricsKey
	);
	if (!metrics) {
		throw new Error("the Overview plan has no metrics entry");
	}
	return metrics.followUp?.(answer) ?? null;
}

describe("Overview: the quiet-hours card loads with the metrics", () => {
	test("a quiet window found: the schedules list loads right after the metrics", () => {
		const next = afterMetrics(gameServer(), metricsAnswer(QUIET_WINDOW));
		expect(next?.queryKey).toEqual(panelKeys.schedules("s1"));
	});

	test("no quiet window: nothing more loads", () => {
		expect(afterMetrics(gameServer(), metricsAnswer(null))).toBeNull();
	});

	test("a member without the schedules permission: nothing more loads", () => {
		const member = gameServer({
			access: { permissions: ["console.read"], role: "member" },
		});
		expect(afterMetrics(member, metricsAnswer(QUIET_WINDOW))).toBeNull();
	});

	test("a member with the schedules permission gets the list", () => {
		const member = gameServer({
			access: { permissions: ["console.read", "schedules"], role: "member" },
		});
		const next = afterMetrics(member, metricsAnswer(QUIET_WINDOW));
		expect(next?.queryKey).toEqual(panelKeys.schedules("s1"));
	});

	test("server not known yet (hard load, no hint): no guess about permissions", () => {
		expect(afterMetrics(undefined, metricsAnswer(QUIET_WINDOW))).toBeNull();
	});

	test("an older API without insights: nothing more loads", () => {
		expect(afterMetrics(gameServer(), {})).toBeNull();
	});
});
