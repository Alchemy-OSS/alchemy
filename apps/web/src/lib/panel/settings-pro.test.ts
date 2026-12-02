import { describe, expect, test } from "bun:test";

import type { GameVariable } from "@alchemy/shared/games";

import {
	activeSectionId,
	matchesSectionItself,
	matchSections,
	neighbourSectionId,
	SETTINGS_SECTIONS,
	searchTokens,
	sectionIdFromHash,
} from "./settings-sections";
import {
	canResetToDefault,
	changedVariables,
	countDifferingFromDefault,
	defaultLabel,
	differsFromDefault,
	initialVariableValues,
	SECRET_MASK,
	VARIABLE_MAX_CHARS,
	variableError,
	variableErrors,
	variablesApply,
	visibleVariables,
} from "./settings-variables";

function variable(
	partial: Partial<GameVariable> & Pick<GameVariable, "key">
): GameVariable {
	return {
		default: "",
		label: partial.key,
		requiresRestart: true,
		type: "string",
		userEditable: true,
		...partial,
	};
}

const MAX_PLAYERS = variable({
	default: "20",
	description: "How many people can join",
	key: "MAX_PLAYERS",
	label: "Max players",
	type: "number",
});
const DIFFICULTY = variable({
	default: "easy",
	key: "DIFFICULTY",
	label: "Difficulty",
	options: ["peaceful", "easy", "normal", "hard"],
	type: "enum",
});
const PVP = variable({
	default: "true",
	key: "PVP",
	label: "PvP",
	type: "boolean",
});
const RCON = variable({
	key: "RCON_PASSWORD",
	label: "RCON password",
	type: "secret",
});
const IMAGE = variable({
	default: "java21",
	key: "IMAGE",
	label: "Image",
	userEditable: false,
});
const VARIABLES = [MAX_PLAYERS, DIFFICULTY, PVP, RCON, IMAGE];

describe("settings sections", () => {
	test("every section has its own id", () => {
		const ids = SETTINGS_SECTIONS.map((section) => section.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("deep links other screens already use still resolve", () => {
		for (const id of ["plan", "version", "ports", "static-ip"]) {
			expect(sectionIdFromHash(`#${id}`)).toBe(id);
		}
	});

	test("a hash resolves to a section, with or without the #", () => {
		expect(sectionIdFromHash("#members")).toBe("members");
		expect(sectionIdFromHash("Members ")).toBe("members");
		expect(sectionIdFromHash("#team")).toBe("members");
		expect(sectionIdFromHash("#danger-zone")).toBe("danger");
		expect(sectionIdFromHash("#hibernate")).toBe("sleep");
	});

	test("an empty, unknown or malformed hash names nothing", () => {
		expect(sectionIdFromHash("")).toBeNull();
		expect(sectionIdFromHash("#")).toBeNull();
		expect(sectionIdFromHash("#nope")).toBeNull();
		expect(sectionIdFromHash("#%E0%A4%A")).toBeNull();
	});

	test("search words are lowercased and split on spaces", () => {
		expect(searchTokens("  Max  Players ")).toEqual(["max", "players"]);
		expect(searchTokens("   ")).toEqual([]);
	});

	test("an empty search keeps every section", () => {
		expect(matchSections("", SETTINGS_SECTIONS).size).toBe(
			SETTINGS_SECTIONS.length
		);
	});

	test("search matches labels, keywords and what a section shows", () => {
		expect([...matchSections("webhook", SETTINGS_SECTIONS)]).toEqual([
			"notifications",
		]);
		expect([...matchSections("DANGER", SETTINGS_SECTIONS)]).toEqual(["danger"]);
		expect(matchSections("max_players", SETTINGS_SECTIONS).size).toBe(0);
		expect([
			...matchSections("max_players", SETTINGS_SECTIONS, {
				variables: ["Max players MAX_PLAYERS"],
			}),
		]).toEqual(["variables"]);
	});

	test("every word of the search has to match", () => {
		expect([...matchSections("custom domain", SETTINGS_SECTIONS)]).toEqual([
			"address",
		]);
		expect(matchSections("custom zebra", SETTINGS_SECTIONS).size).toBe(0);
	});

	test("a search that names the section shows all of its rows", () => {
		const variables = SETTINGS_SECTIONS.find((s) => s.id === "variables");
		expect(matchesSectionItself("startup", variables)).toBe(true);
		expect(matchesSectionItself("max players", variables)).toBe(false);
		expect(matchesSectionItself("", variables)).toBe(true);
		expect(matchesSectionItself("anything", undefined)).toBe(true);
	});

	test("the section in view is the last one past the line", () => {
		const positions = [
			{ id: "general", top: -400 },
			{ id: "version", top: 90 },
			{ id: "variables", top: 600 },
		];
		expect(activeSectionId(positions, 120)).toBe("version");
		expect(activeSectionId(positions, -500)).toBe("general");
		expect(activeSectionId(positions, 120, true)).toBe("variables");
		expect(activeSectionId([], 120)).toBeNull();
	});

	test("next and previous section stay inside the list", () => {
		const ids = ["general", "version", "variables"];
		expect(neighbourSectionId(ids, "general", 1)).toBe("version");
		expect(neighbourSectionId(ids, "general", -1)).toBe("general");
		expect(neighbourSectionId(ids, "variables", 1)).toBe("variables");
		expect(neighbourSectionId(ids, null, 1)).toBe("general");
		expect(neighbourSectionId(ids, "gone", -1)).toBe("general");
		expect(neighbourSectionId([], "general", 1)).toBeNull();
	});
});

describe("startup variables", () => {
	test("form values are the saved override, else the default", () => {
		expect(initialVariableValues(VARIABLES, { MAX_PLAYERS: "50" })).toEqual({
			DIFFICULTY: "easy",
			IMAGE: "java21",
			MAX_PLAYERS: "50",
			PVP: "true",
			RCON_PASSWORD: "",
		});
	});

	test("numbers, options, length and line breaks are checked", () => {
		expect(variableError(MAX_PLAYERS, "20")).toBeNull();
		expect(variableError(MAX_PLAYERS, "")).toBeNull();
		expect(variableError(MAX_PLAYERS, "-1.5")).toBeNull();
		expect(variableError(MAX_PLAYERS, "lots")).toBe("Enter a number, like 20");
		expect(variableError(DIFFICULTY, "hard")).toBeNull();
		expect(variableError(DIFFICULTY, "brutal")).toBe("Pick one of the options");
		expect(variableError(IMAGE, "a\nb")).toBe("Use a single line");
		expect(variableError(IMAGE, "x".repeat(VARIABLE_MAX_CHARS))).toBeNull();
		expect(variableError(IMAGE, "x".repeat(VARIABLE_MAX_CHARS + 1))).toBe(
			`Use at most ${VARIABLE_MAX_CHARS} characters`
		);
	});

	test("a saved secret is never an error", () => {
		expect(variableError(RCON, SECRET_MASK)).toBeNull();
	});

	test("only keys with a problem carry an error", () => {
		expect(
			variableErrors(VARIABLES, { DIFFICULTY: "easy", MAX_PLAYERS: "x" })
		).toEqual({ MAX_PLAYERS: "Enter a number, like 20" });
	});

	test("a value differs from the default, a secret never does", () => {
		expect(differsFromDefault(MAX_PLAYERS, "20")).toBe(false);
		expect(differsFromDefault(MAX_PLAYERS, "40")).toBe(true);
		expect(differsFromDefault(RCON, SECRET_MASK)).toBe(false);
		expect(
			countDifferingFromDefault(VARIABLES, {
				DIFFICULTY: "hard",
				IMAGE: "java21",
				MAX_PLAYERS: "40",
				PVP: "true",
				RCON_PASSWORD: SECRET_MASK,
			})
		).toBe(2);
	});

	test("reset to default is offered only where it does something", () => {
		expect(canResetToDefault(MAX_PLAYERS, "40")).toBe(true);
		expect(canResetToDefault(MAX_PLAYERS, "20")).toBe(false);
		expect(canResetToDefault(MAX_PLAYERS, "40", true)).toBe(false);
		expect(canResetToDefault(IMAGE, "java17")).toBe(false);
	});

	test("defaults read as words", () => {
		expect(defaultLabel(PVP)).toBe("on");
		expect(defaultLabel({ ...PVP, default: "false" })).toBe("off");
		expect(defaultLabel(RCON)).toBe("empty");
		expect(defaultLabel(MAX_PLAYERS)).toBe("20");
	});

	test("unsaved edits are the editable values that differ from the saved ones", () => {
		const baseline = initialVariableValues(VARIABLES, {});
		const values = { ...baseline, IMAGE: "java17", MAX_PLAYERS: "40" };
		expect(changedVariables(VARIABLES, baseline, values)).toEqual({
			MAX_PLAYERS: "40",
		});
		expect(changedVariables(VARIABLES, baseline, values, true)).toEqual({});
		expect(changedVariables(VARIABLES, baseline, baseline)).toEqual({});
	});

	test("search narrows the rows by label, key or description", () => {
		const keys = (rows: GameVariable[]) => rows.map((row) => row.key);
		expect(keys(visibleVariables(VARIABLES, { query: "max" }))).toEqual([
			"MAX_PLAYERS",
		]);
		expect(keys(visibleVariables(VARIABLES, { query: "rcon_pass" }))).toEqual([
			"RCON_PASSWORD",
		]);
		expect(keys(visibleVariables(VARIABLES, { query: "people join" }))).toEqual(
			["MAX_PLAYERS"]
		);
	});

	test("a search that names no row keeps them all", () => {
		expect(visibleVariables(VARIABLES, { query: "startup" })).toHaveLength(
			VARIABLES.length
		);
		expect(visibleVariables(VARIABLES)).toHaveLength(VARIABLES.length);
	});

	test("changed only keeps the rows that differ from the default", () => {
		const values = { ...initialVariableValues(VARIABLES, {}), PVP: "false" };
		expect(
			visibleVariables(VARIABLES, { onlyChanged: true, values }).map(
				(row) => row.key
			)
		).toEqual(["PVP"]);
		expect(
			visibleVariables(VARIABLES, {
				onlyChanged: true,
				values: initialVariableValues(VARIABLES, {}),
			})
		).toHaveLength(VARIABLES.length);
	});

	test("a running server restarts, a stopped one waits for the next start", () => {
		expect(variablesApply("running")).toBe("restarts");
		expect(variablesApply("starting")).toBe("restarts");
		expect(variablesApply("stopped")).toBe("next-start");
		expect(variablesApply(undefined)).toBe("next-start");
	});
});
