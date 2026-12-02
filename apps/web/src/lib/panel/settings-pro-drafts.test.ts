import { describe, expect, test } from "bun:test";

import {
	type DraftState,
	joinWords,
	restartFollowUp,
	summarizeDrafts,
} from "./settings-drafts";

function draft(
	partial: Partial<DraftState> & Pick<DraftState, "id">
): DraftState {
	return {
		dirty: true,
		invalid: false,
		label: partial.id,
		pending: false,
		...partial,
	};
}

describe("settings drafts", () => {
	test("words join with commas and a final and", () => {
		expect(joinWords([])).toBe("");
		expect(joinWords(["A"])).toBe("A");
		expect(joinWords(["A", "B"])).toBe("A and B");
		expect(joinWords(["A", "B", "C"])).toBe("A, B and C");
	});

	test("nothing dirty means nothing to save", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "general", label: "General" }),
		]);
		expect(summary.dirty).toHaveLength(0);
		expect(summary.changes).toBe(0);
		expect(summary.where).toBe("");
		expect(summary.saveLabel).toBe("Save");
	});

	test("one dirty card is named in the bar and in the leave question", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "general", label: "General" }),
			draft({ changes: 3, id: "variables", label: "Startup variables" }),
		]);
		expect(summary.where).toBe("Startup variables");
		expect(summary.guardLabel).toBe("Startup variables");
		expect(summary.changes).toBe(3);
	});

	test("several dirty cards are counted together", () => {
		const summary = summarizeDrafts([
			draft({ id: "general", label: "General" }),
			draft({ changes: 2, id: "variables", label: "Startup variables" }),
			draft({ id: "ports", label: "Extra ports" }),
		]);
		expect(summary.where).toBe("General, Startup variables and Extra ports");
		expect(summary.guardLabel).toBe("your settings");
		expect(summary.changes).toBe(4);
	});

	test("more than three cards are only counted", () => {
		const summary = summarizeDrafts(
			["a", "b", "c", "d"].map((id) => draft({ id }))
		);
		expect(summary.where).toBe("4 sections");
	});

	test("a restart is named on the save button only when a dirty card needs it", () => {
		expect(
			summarizeDrafts([draft({ id: "variables", restarts: true })]).saveLabel
		).toBe("Save and restart");
		expect(
			summarizeDrafts([
				draft({ dirty: false, id: "variables", restarts: true }),
				draft({ id: "general" }),
			]).saveLabel
		).toBe("Save");
	});

	test("invalid counts only on dirty cards, pending on any", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "sleep", invalid: true }),
			draft({ id: "general" }),
			draft({ dirty: false, id: "ports", pending: true }),
		]);
		expect(summary.invalid).toBe(false);
		expect(summary.pending).toBe(true);
		expect(
			summarizeDrafts([draft({ id: "sleep", invalid: true })]).invalid
		).toBe(true);
	});

	test("the restart follow-up names what waits, once", () => {
		expect(
			restartFollowUp(
				[
					{ needsRestart: true, what: "the new ports" },
					undefined,
					{ needsRestart: true, what: "the new ports" },
					{ needsRestart: true },
				],
				"running"
			)
		).toBe(
			"Saved. Restart the server to apply the new ports and your changes."
		);
	});

	test("no follow-up when nothing waits or the server is not running", () => {
		expect(restartFollowUp([{}, undefined], "running")).toBeNull();
		expect(
			restartFollowUp(
				[{ needsRestart: true, what: "the new ports" }],
				"stopped"
			)
		).toBeNull();
		expect(restartFollowUp([{ needsRestart: true }], undefined)).toBeNull();
	});
});
