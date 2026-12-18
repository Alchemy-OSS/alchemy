import { describe, expect, test } from "bun:test";
import {
	type SteamUpdatePolicy,
	steamPolicySettings,
} from "@alchemy/shared/steam-updates";

import {
	decideSteamUpdate,
	type SteamPolicyInput,
} from "../src/services/steam-update-policy";

/** #93: the policy decision for a detected game update (pure). */

const DETECTED = new Date("2026-12-19T10:00:00.000Z");
const MINUTE = 60_000;

function at(minutes: number): Date {
	return new Date(DETECTED.getTime() + minutes * MINUTE);
}

function input(
	policy: SteamUpdatePolicy,
	fields: Partial<SteamPolicyInput> = {}
): SteamPolicyInput {
	return {
		canWarn: true,
		detectedAt: DETECTED,
		mapChanged: false,
		now: DETECTED,
		playersOnline: 3,
		scheduledFor: null,
		settings: steamPolicySettings({ policy }),
		warned: [],
		...fields,
	};
}

describe("decideSteamUpdate", () => {
	test("manual never acts, even when empty", () => {
		expect(decideSteamUpdate(input("manual", { playersOnline: 0 }))).toEqual({
			type: "none",
		});
	});

	test("every automatic policy updates an empty server at once", () => {
		for (const policy of [
			"immediate",
			"when_empty",
			"map_change",
			"empty_or_delay",
		] as const) {
			expect(decideSteamUpdate(input(policy, { playersOnline: 0 }))).toEqual({
				reason: "empty",
				type: "update",
			});
		}
	});

	test("when_empty and map_change wait while players are on", () => {
		expect(decideSteamUpdate(input("when_empty"))).toEqual({
			scheduledFor: null,
			type: "wait",
		});
		// The map is not tracked yet: map_change behaves like when_empty.
		expect(decideSteamUpdate(input("map_change"))).toEqual({
			scheduledFor: null,
			type: "wait",
		});
		expect(
			decideSteamUpdate(input("map_change", { mapChanged: true }))
		).toEqual({ reason: "map_change", type: "update" });
	});

	test("unknown player counts never count as empty", () => {
		expect(
			decideSteamUpdate(input("when_empty", { playersOnline: null }))
		).toEqual({ scheduledFor: null, type: "wait" });
	});

	test("immediate warns at the largest warning, then updates at the deadline", () => {
		const first = decideSteamUpdate(input("immediate"));
		expect(first).toEqual({
			last: false,
			marks: [10],
			minutes: 10,
			scheduledFor: at(10),
			type: "warn",
		});
		const stored = { scheduledFor: at(10), warned: [10] };
		expect(
			decideSteamUpdate(input("immediate", { ...stored, now: at(2) }))
		).toEqual({ scheduledFor: at(10), type: "wait" });
		expect(
			decideSteamUpdate(input("immediate", { ...stored, now: at(5) }))
		).toMatchObject({ last: false, marks: [5], minutes: 5, type: "warn" });
		expect(
			decideSteamUpdate(
				input("immediate", {
					now: at(9),
					scheduledFor: at(10),
					warned: [10, 5],
				})
			)
		).toMatchObject({ last: true, marks: [1], minutes: 1, type: "warn" });
		expect(
			decideSteamUpdate(
				input("immediate", {
					now: at(10),
					scheduledFor: at(10),
					warned: [10, 5, 1],
				})
			)
		).toEqual({ reason: "deadline", type: "update" });
	});

	test("immediate without chat updates at once", () => {
		expect(decideSteamUpdate(input("immediate", { canWarn: false }))).toEqual({
			reason: "deadline",
			type: "update",
		});
	});

	test("empty_or_delay counts the delay from detection and warns before it", () => {
		expect(decideSteamUpdate(input("empty_or_delay"))).toEqual({
			scheduledFor: at(15),
			type: "wait",
		});
		expect(
			decideSteamUpdate(input("empty_or_delay", { now: at(5) }))
		).toMatchObject({ marks: [10], minutes: 10, type: "warn" });
		expect(
			decideSteamUpdate(
				input("empty_or_delay", { now: at(15), scheduledFor: at(15) })
			)
		).toEqual({ reason: "deadline", type: "update" });
	});

	test("a late check sends one warning and marks the missed ones", () => {
		expect(
			decideSteamUpdate(
				input("empty_or_delay", { now: at(14.5), scheduledFor: at(15) })
			)
		).toEqual({
			last: true,
			marks: [10, 5, 1],
			minutes: 1,
			scheduledFor: at(15),
			type: "warn",
		});
	});

	test("a short delay warns with the real time left", () => {
		const settings = steamPolicySettings({
			maxDelayMinutes: 3,
			policy: "empty_or_delay",
		});
		expect(decideSteamUpdate({ ...input("empty_or_delay"), settings })).toEqual(
			{
				last: false,
				marks: [10, 5],
				minutes: 3,
				scheduledFor: at(3),
				type: "warn",
			}
		);
	});

	test("without chat, empty_or_delay just waits for the deadline", () => {
		expect(
			decideSteamUpdate(
				input("empty_or_delay", { canWarn: false, now: at(14) })
			)
		).toEqual({ scheduledFor: at(15), type: "wait" });
	});
});
