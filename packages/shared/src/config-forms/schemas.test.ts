import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { GAMES } from "../games";
import { CS2_SERVER_CFG } from "./cs2";
import { CONFIG_FORM_SCHEMAS, configFormFor } from "./forms";
import { BEDROCK_SERVER_PROPERTIES } from "./minecraft-bedrock";
import { JAVA_SERVER_PROPERTIES } from "./minecraft-java";
import { configValues, parseConfig } from "./parse";
import { TF2_SERVER_CFG } from "./tf2";
import {
	CONFIG_GROUPS,
	type ConfigChoiceField,
	type ConfigNumberField,
} from "./types";
import {
	isSecretKey,
	matchChoice,
	sameValue,
	toggleState,
	toggleValue,
	validateConfigValue,
} from "./values";

const SCHEMAS = CONFIG_FORM_SCHEMAS;

const EM_DASH = String.fromCharCode(0x20_14);
const HIBERNATE = /hibernat/i;

describe("schemas", () => {
	for (const schema of SCHEMAS) {
		test(`${schema.id}: fields are complete and in plain words`, () => {
			expect(schema.sources.length).toBeGreaterThan(0);
			const keys = new Set<string>();
			for (const field of schema.fields) {
				expect(keys.has(field.key)).toBe(false);
				keys.add(field.key);
				expect(CONFIG_GROUPS).toContain(field.group);
				expect(field.label.length).toBeGreaterThan(0);
				expect(field.help.length).toBeGreaterThan(0);
				expect(field.help.length).toBeLessThanOrEqual(120);
				expect(`${field.label} ${field.help}`).not.toContain(EM_DASH);
				expect(field.help).not.toMatch(HIBERNATE);
				// Every default is a value the form itself accepts.
				expect(
					validateConfigValue(schema.dialect, field, field.default)
				).toBeNull();
			}
		});
	}

	test("password fields are secret", () => {
		const secrets = SCHEMAS.flatMap((schema) =>
			schema.fields.filter((field) => field.secret).map((field) => field.key)
		);
		expect(secrets).toContain("rcon.password");
		expect(secrets).toContain("rcon_password");
		expect(secrets).toContain("sv_password");
	});

	test("startup variables named in managedBy exist in the game catalog", () => {
		const pairs: [typeof JAVA_SERVER_PROPERTIES, keyof typeof GAMES][] = [
			[JAVA_SERVER_PROPERTIES, "minecraft-java"],
			[BEDROCK_SERVER_PROPERTIES, "minecraft-bedrock"],
			[CS2_SERVER_CFG, "cs2"],
			[TF2_SERVER_CFG, "tf2"],
		];
		for (const [schema, gameId] of pairs) {
			const known = new Set([
				...GAMES[gameId].variables.map((variable) => variable.key),
				...Object.keys(GAMES[gameId].env),
			]);
			for (const field of schema.fields) {
				const managed = field.managedBy;
				if (managed && "variable" in managed && managed.variable) {
					expect(known.has(managed.variable)).toBe(true);
				}
			}
		}
	});

	test("the fixtures' values fit the schema they belong to", () => {
		const cases: [string, typeof JAVA_SERVER_PROPERTIES][] = [
			["java-26.properties", JAVA_SERVER_PROPERTIES],
			["java-legacy.properties", JAVA_SERVER_PROPERTIES],
			["bedrock.properties", BEDROCK_SERVER_PROPERTIES],
			["cs2-overrides.cfg", CS2_SERVER_CFG],
			["tf2-server.cfg", TF2_SERVER_CFG],
		];
		for (const [name, schema] of cases) {
			const text = readFileSync(
				join(import.meta.dir, "fixtures", name),
				"utf8"
			);
			const values = configValues(parseConfig(text, schema.dialect));
			for (const field of schema.fields) {
				const value = values.get(field.key);
				if (value !== undefined) {
					expect([
						field.key,
						validateConfigValue(schema.dialect, field, value),
					]).toEqual([field.key, null]);
				}
			}
		}
	});
});

describe("configFormFor", () => {
	test("matches each game's own file only", () => {
		expect(configFormFor("minecraft-java", "server.properties")?.schema).toBe(
			JAVA_SERVER_PROPERTIES
		);
		expect(
			configFormFor("minecraft-bedrock", "server.properties")?.schema
		).toBe(BEDROCK_SERVER_PROPERTIES);
		expect(configFormFor("tf2", "tf/cfg/server.cfg")?.schema).toBe(
			TF2_SERVER_CFG
		);
		expect(
			configFormFor("minecraft-java", "plugins/server.properties")
		).toBeNull();
		expect(configFormFor("tf2", "server.cfg")).toBeNull();
		expect(configFormFor("cs2", "server.properties")).toBeNull();
	});

	test("CS2 server.cfg points to the file that keeps changes", () => {
		const match = configFormFor("cs2", "game/csgo/cfg/server.cfg");
		expect(match?.schema).toBe(CS2_SERVER_CFG);
		expect(match?.replacedOnStart?.lastingPath).toBe(
			"game/csgo/cfg/gamemode_competitive_server.cfg"
		);
		const overrides = configFormFor(
			"cs2",
			"game/csgo/cfg/gamemode_competitive_server.cfg"
		);
		expect(overrides?.schema).toBe(CS2_SERVER_CFG);
		expect(overrides?.replacedOnStart).toBeUndefined();
		// The lasting file is one of the game's quick config files.
		expect(GAMES.cs2.configFiles.map((file) => file.path)).toContain(
			match?.replacedOnStart?.lastingPath ?? "missing"
		);
	});

	test("every game's configured server file has a form", () => {
		expect(
			configFormFor(
				"minecraft-java",
				GAMES["minecraft-java"].configFiles[0]?.path ?? ""
			)
		).not.toBeNull();
		expect(
			configFormFor(
				"minecraft-bedrock",
				GAMES["minecraft-bedrock"].configFiles[0]?.path ?? ""
			)
		).not.toBeNull();
		expect(
			configFormFor("cs2", GAMES.cs2.configFiles[0]?.path ?? "")
		).not.toBeNull();
		expect(
			configFormFor("tf2", GAMES.tf2.configFiles[0]?.path ?? "")
		).not.toBeNull();
	});
});

describe("values", () => {
	const field = (key: string) => {
		const found = [...SCHEMAS]
			.flatMap((s) => s.fields)
			.find((f) => f.key === key);
		if (!found) {
			throw new Error(key);
		}
		return found;
	};

	test("numbers: whole numbers, decimals and ranges", () => {
		const view = field("view-distance") as ConfigNumberField;
		expect(validateConfigValue("java-properties", view, "10")).toBeNull();
		expect(validateConfigValue("java-properties", view, "2")).toBe(
			"Use a number from 3 to 32."
		);
		expect(validateConfigValue("java-properties", view, "33")).toBe(
			"Use a number from 3 to 32."
		);
		expect(validateConfigValue("java-properties", view, "ten")).toBe(
			"Enter a whole number."
		);
		expect(validateConfigValue("java-properties", view, "10.5")).toBe(
			"Enter a whole number."
		);
		const threshold = field("player-position-acceptance-threshold");
		expect(
			validateConfigValue("bedrock-properties", threshold, "0.75")
		).toBeNull();
		expect(validateConfigValue("bedrock-properties", threshold, "-1")).toBe(
			"Use 0 or more."
		);
	});

	test("choices accept values and aliases in any case", () => {
		const difficulty = field("difficulty") as ConfigChoiceField;
		expect(matchChoice(difficulty, "HARD")?.value).toBe("hard");
		expect(matchChoice(difficulty, "2")?.value).toBe("normal");
		expect(validateConfigValue("java-properties", difficulty, "brutal")).toBe(
			"Pick one of the options."
		);
		const levelType = JAVA_SERVER_PROPERTIES.fields.find(
			(f) => f.key === "level-type"
		) as ConfigChoiceField;
		expect(matchChoice(levelType, "FLAT")?.value).toBe("minecraft:flat");
		expect(sameValue(levelType, "normal", "minecraft:normal")).toBe(true);
	});

	test("toggles keep the file's style", () => {
		expect(toggleState("TRUE")).toBe(true);
		expect(toggleState("0")).toBe(false);
		expect(toggleState("1.0")).toBe(true);
		expect(toggleState("maybe")).toBeNull();
		expect(toggleValue(true, "0", CS2_SERVER_CFG)).toBe("1");
		expect(toggleValue(false, "true", CS2_SERVER_CFG)).toBe("false");
		expect(toggleValue(true, undefined, CS2_SERVER_CFG)).toBe("1");
		expect(toggleValue(true, undefined, JAVA_SERVER_PROPERTIES)).toBe("true");
		expect(sameValue(field("mp_halftime"), "true", "1")).toBe(true);
	});

	test("dialect limits", () => {
		expect(validateConfigValue("source-cfg", null, 'say "hi"')).toBe(
			"Double quotes can't be used here."
		);
		expect(validateConfigValue("bedrock-properties", null, "a\nb")).toBe(
			"Keep this on one line."
		);
		expect(validateConfigValue("java-properties", null, "a\nb")).toBeNull();
	});

	test("unknown keys that look like passwords are secret", () => {
		expect(isSecretKey("management-server-tls-keystore-password")).toBe(true);
		expect(isSecretKey("tv_password")).toBe(true);
		expect(isSecretKey("SRCDS_PW")).toBe(true);
		expect(isSecretKey("management-server-secret")).toBe(true);
		expect(isSecretKey("max-players")).toBe(false);
		expect(isSecretKey("sv_pure")).toBe(false);
	});
});
