import { describe, expect, test } from "bun:test";

import { UNRESPONSIVE_ACTIONS } from "@alchemy/shared/unresponsive";

import { matchSections, SETTINGS_SECTIONS } from "./settings-sections";
import {
	UNRESPONSIVE_OPTIONS,
	unresponsiveAgentNote,
	unresponsiveExplainer,
	unresponsiveOption,
} from "./unresponsive";

describe("hung server detection setting", () => {
	test("every action the API accepts can be picked, notify first (the default)", () => {
		expect(UNRESPONSIVE_OPTIONS.map((option) => option.value).sort()).toEqual(
			[...UNRESPONSIVE_ACTIONS].sort()
		);
		expect(UNRESPONSIVE_OPTIONS[0]?.value).toBe("notify");
		expect(unresponsiveOption("restart").label).toBe("Tell me and restart it");
	});

	test("an unknown action shows the default option", () => {
		expect(unresponsiveOption("reboot" as never).value).toBe("notify");
	});

	test("the explainer uses the numbers the control plane sends", () => {
		const text = unresponsiveExplainer({
			failedChecks: 5,
			startupGraceSeconds: 300,
			windowSeconds: 120,
		});
		expect(text).toContain("every 30 seconds");
		expect(text).toContain("misses 5 answers in a row over at least 2 minutes");
		expect(text).toContain("first 5 minutes after a start");
		expect(text).toContain("asleep");
		expect(
			unresponsiveExplainer({
				failedChecks: 3,
				startupGraceSeconds: 60,
				windowSeconds: 45,
			})
		).toContain("misses 3 answers in a row over at least 45 seconds");
	});

	test("an agent without the checks gets an update note", () => {
		expect(unresponsiveAgentNote({ agentSupported: true })).toBeNull();
		expect(unresponsiveAgentNote({ agentSupported: false })).toContain(
			"updated"
		);
	});

	test("settings search finds the setting by plain words", () => {
		for (const query of ["not responding", "frozen", "stuck"]) {
			expect(matchSections(query, SETTINGS_SECTIONS).has("notifications")).toBe(
				true
			);
		}
	});
});
