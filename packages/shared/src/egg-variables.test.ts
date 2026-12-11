/**
 * The variables of an egg: how Laravel style rules become template
 * variable fields, and that a rule nobody knows is listed, not guessed.
 */
import { describe, expect, test } from "bun:test";

import {
	draftVariables,
	eggWithVariable,
	notes,
	variable,
} from "./egg-fixtures.test-helper";
import { parseEggRules } from "./egg-variables";

/** The draft variable of one egg variable `X` with these rules. */
const one = (rules: string, value = "", editable = true) =>
	draftVariables(
		eggWithVariable("./server {{X}}", variable("X", value, rules, editable))
	)[0];

describe("rules", () => {
	test("the rule kinds the importer knows", () => {
		expect(parseEggRules("required|string|max:20")).toMatchObject({
			max: 20,
			unmapped: [],
		});
		expect(parseEggRules("required|integer|between:0,5")).toMatchObject({
			between: [0, 5],
			integer: true,
			numeric: true,
		});
		expect(parseEggRules("required|string|in:a,b,c").options).toEqual([
			"a",
			"b",
			"c",
		]);
		expect(parseEggRules("nullable|alpha_num|size:32")).toMatchObject({
			alphabet: "A-Za-z0-9",
			size: 32,
		});
		expect(parseEggRules("boolean").boolean).toBe(true);
	});

	test("a regex rule keeps its pipes and runs to the end", () => {
		const parsed = parseEggRules("required|regex:/^(a|b|c)$/");
		expect(parsed.regex).toBe("^(a|b|c)$");
		expect(parsed.unmapped).toEqual([]);
		// Flags cannot be written as a plain pattern: listed, not guessed.
		expect(parseEggRules("regex:/^a$/i").unmapped).toEqual(["regex:/^a$/i"]);
	});

	test("a rule it does not know is listed, not approximated", () => {
		const parsed = parseEggRules("required|url|digits_between:1,5|max:x");
		expect(parsed.unmapped).toEqual(["url", "digits_between:1,5", "max:x"]);
		const raw = eggWithVariable(
			"./server {{SITE}}",
			variable("SITE", "", "nullable|url")
		);
		expect(notes(raw)).toContain('SITE: the rule "url" was not mapped');
	});

	test("how rules become variable fields", () => {
		expect(one("required|string|in:easy,hard", "easy")).toMatchObject({
			options: ["easy", "hard"],
			type: "enum",
		});
		expect(one("boolean", "1")).toMatchObject({
			options: ["0", "1"],
			type: "enum",
		});
		expect(one("boolean", "true")).toMatchObject({
			options: ["true", "false"],
			type: "enum",
		});
		expect(one("required|numeric|min:1|max:9", "3")).toMatchObject({
			max: 9,
			min: 1,
			type: "number",
		});
		expect(one("required|regex:/^[a-z]+$/", "abc")).toMatchObject({
			pattern: "^[a-z]+$",
			type: "string",
		});
		expect(one("nullable|alpha_num|size:32")).toMatchObject({
			pattern: "^[A-Za-z0-9]{32,32}$",
		});
		expect(one("required|string")).toEqual({
			default: "",
			key: "X",
			label: "x",
			type: "string",
		});
	});

	test("a secret is recognised by its name, and said so", () => {
		const raw = eggWithVariable(
			"./server {{RCON_PASSWORD}}",
			variable("RCON_PASSWORD", "", "nullable|string")
		);
		expect(draftVariables(raw)[0]).toMatchObject({ type: "secret" });
		expect(notes(raw)).toContain("RCON_PASSWORD: looks like a secret");
	});

	test("a variable the customer cannot edit stays read-only", () => {
		expect(one("required|string", "mod", false)).toMatchObject({
			key: "X",
			userEditable: false,
		});
	});
});
