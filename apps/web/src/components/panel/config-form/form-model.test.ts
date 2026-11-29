import { describe, expect, test } from "bun:test";
import { CS2_SERVER_CFG } from "@alchemy/shared/config-forms/cs2";
import { JAVA_SERVER_PROPERTIES } from "@alchemy/shared/config-forms/minecraft-java";

import {
	buildRows,
	defaultValueFor,
	filterRows,
	keysNeedingRestart,
	OTHER_GROUP,
	setEdit,
	workingText,
} from "./form-model";

const JAVA = [
	"#Minecraft server properties",
	"max-players=20",
	"difficulty=easy",
	"pvp=true",
	"my-plugin-option=42",
	"management-server-secret=abc",
	"",
].join("\n");

const row = (rows: ReturnType<typeof buildRows>, key: string) => {
	const found = rows.find((r) => r.key === key);
	if (!found) {
		throw new Error(`no row ${key}`);
	}
	return found;
};

describe("buildRows", () => {
	test("known keys, defaults for missing keys, unknown keys last", () => {
		const rows = buildRows(JAVA_SERVER_PROPERTIES, JAVA, JAVA, {});
		expect(row(rows, "max-players").current).toBe("20");
		expect(row(rows, "view-distance").current).toBe("10");
		expect(row(rows, "view-distance").isDefault).toBe(true);
		expect(row(rows, "difficulty").group).toBe("Rules");
		// Legacy key shown because the file has it; others hidden.
		expect(row(rows, "pvp").field?.legacy).toBe(true);
		expect(rows.some((r) => r.key === "allow-nether")).toBe(false);
		const other = rows.filter((r) => r.group === OTHER_GROUP);
		expect(other.map((r) => r.key)).toEqual([
			"my-plugin-option",
			"management-server-secret",
		]);
		expect(row(rows, "management-server-secret").secret).toBe(true);
		expect(rows.at(-1)?.group).toBe(OTHER_GROUP);
		expect(rows.every((r) => !r.changed)).toBe(true);
	});

	test("edits mark rows changed and are validated", () => {
		const edits = setEdit(
			JAVA_SERVER_PROPERTIES,
			JAVA,
			{},
			"view-distance",
			"99"
		);
		const rows = buildRows(JAVA_SERVER_PROPERTIES, JAVA, JAVA, edits);
		expect(row(rows, "view-distance").changed).toBe(true);
		expect(row(rows, "view-distance").error).toBe("Use a number from 3 to 32.");
		expect(row(rows, "max-players").error).toBeNull();
	});

	test("changes made in the text view show as changed in the form", () => {
		const draft = JAVA.replace("max-players=20", "max-players=5");
		const rows = buildRows(JAVA_SERVER_PROPERTIES, JAVA, draft, {});
		expect(row(rows, "max-players").changed).toBe(true);
		expect(row(rows, "max-players").current).toBe("5");
	});
});

describe("setEdit", () => {
	test("setting a value back drops the edit", () => {
		let edits = setEdit(JAVA_SERVER_PROPERTIES, JAVA, {}, "max-players", "8");
		expect(edits).toEqual({ "max-players": "8" });
		edits = setEdit(JAVA_SERVER_PROPERTIES, JAVA, edits, "max-players", "20");
		expect(edits).toEqual({});
		// A missing key set to its default writes nothing.
		edits = setEdit(JAVA_SERVER_PROPERTIES, JAVA, {}, "view-distance", "10");
		expect(edits).toEqual({});
		expect(workingText(JAVA_SERVER_PROPERTIES, JAVA, edits)).toBe(JAVA);
	});

	test("the written text changes one line per edit", () => {
		const edits = setEdit(
			JAVA_SERVER_PROPERTIES,
			JAVA,
			{},
			"difficulty",
			"hard"
		);
		expect(workingText(JAVA_SERVER_PROPERTIES, JAVA, edits)).toBe(
			JAVA.replace("difficulty=easy", "difficulty=hard")
		);
	});
});

describe("search", () => {
	test("matches label and key in any case", () => {
		const rows = buildRows(JAVA_SERVER_PROPERTIES, JAVA, JAVA, {});
		expect(filterRows(rows, "MAXIMUM players").map((r) => r.key)).toContain(
			"max-players"
		);
		expect(filterRows(rows, "rcon.port").map((r) => r.key)).toEqual([
			"rcon.port",
		]);
		expect(filterRows(rows, "plugin").map((r) => r.key)).toEqual([
			"my-plugin-option",
		]);
		expect(filterRows(rows, "  ").length).toBe(rows.length);
		expect(filterRows(rows, "nothing like this")).toEqual([]);
	});
});

describe("defaults and restarts", () => {
	test("reset keeps the file's on/off style", () => {
		const field = CS2_SERVER_CFG.fields.find(
			(f) => f.key === "mp_friendlyfire"
		);
		if (!field) {
			throw new Error("missing field");
		}
		expect(defaultValueFor(CS2_SERVER_CFG, field, "0")).toBe("1");
		expect(defaultValueFor(CS2_SERVER_CFG, field, "false")).toBe("true");
	});

	test("restart is needed only when a restart field changed", () => {
		const after = JAVA.replace("max-players=20", "max-players=4");
		expect(keysNeedingRestart(JAVA_SERVER_PROPERTIES, JAVA, after)).toEqual([
			"max-players",
		]);
		expect(
			keysNeedingRestart(JAVA_SERVER_PROPERTIES, JAVA, `#note\n${JAVA}`)
		).toEqual([]);
	});
});
