import { randomBytes } from "node:crypto";

import {
	type GameDefinition,
	type GameVariable,
	GENERATED_SECRET_BYTES,
	getGame,
	isWeakSecret,
	launchSafeSecret,
} from "@alchemy/shared/games";
import {
	REQUIRED_VALUE_MESSAGE,
	VARIABLE_VALUE_MAX_CHARS,
	variableValueIssue,
} from "@alchemy/shared/games-env";

/** Placeholder returned to clients instead of secret variable values. */
export const SECRET_MASK = "••••••";

const MAX_VARIABLE_LENGTH = VARIABLE_VALUE_MAX_CHARS;
const MULTILINE = /[\r\n\0]/;

function secretKeys(game: GameDefinition | undefined): Set<string> {
	return new Set(
		(game?.variables ?? []).filter((v) => v.type === "secret").map((v) => v.key)
	);
}

function toRecord(
	vars: Map<string, string> | Record<string, string> | null | undefined
): Record<string, string> {
	if (!vars) {
		return {};
	}
	if (vars instanceof Map) {
		return Object.fromEntries(vars.entries());
	}
	return { ...vars };
}

/** Replace non-empty secret values (per the catalog's `type: "secret"`) with `SECRET_MASK`. */
export function maskVariables(
	gameId: string,
	vars: Map<string, string> | Record<string, string> | null | undefined
): Record<string, string> {
	const secrets = secretKeys(getGame(gameId));
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(toRecord(vars))) {
		out[key] = secrets.has(key) && value !== "" ? SECRET_MASK : value;
	}
	return out;
}

/**
 * Merge a PATCH of variables onto the stored ones. Incoming `SECRET_MASK`
 * values keep the previous value; an empty string resets a variable to its
 * catalog default (removed from the overrides).
 */
export function mergeVariables(
	gameId: string,
	previous: Map<string, string> | Record<string, string> | null | undefined,
	incoming: Record<string, string>
): Record<string, string> {
	const secrets = secretKeys(getGame(gameId));
	const result = toRecord(previous);
	for (const [key, value] of Object.entries(incoming)) {
		if (value === SECRET_MASK && secrets.has(key)) {
			continue;
		}
		if (value === "") {
			delete result[key];
			continue;
		}
		result[key] = value;
	}
	return result;
}

export interface VariableIssue {
	key: string;
	message: string;
}

/**
 * Validate user variable overrides against the game catalog. Unknown keys,
 * read-only variables, weak generated passwords and every value that
 * `variableValueIssue` of `@alchemy/shared/games` refuses (type, range,
 * minimum length, pattern, launch argument characters, size) are rejected.
 */
function checkValue(def: GameVariable, value: string): string | null {
	if (value === SECRET_MASK && def.type === "secret") {
		return null;
	}
	if (def.userEditable === false) {
		return "Variable is read-only";
	}
	if (value.length > MAX_VARIABLE_LENGTH) {
		return `Must be at most ${MAX_VARIABLE_LENGTH} characters`;
	}
	if (MULTILINE.test(value)) {
		return "Must be a single line";
	}
	if (value === "") {
		// An empty value resets to the default, which a required one lacks.
		return def.required ? REQUIRED_VALUE_MESSAGE : null;
	}
	if (def.generate && isWeakSecret(value)) {
		// v3 H1: "changeme" is the public image default anyone can guess.
		return "This password is too easy to guess; choose another one";
	}
	// Type, range, minimum length, pattern and launch argument rules live
	// in one place, shared with the deploy wizard.
	return variableValueIssue(def, value);
}

export function validateVariables(
	game: GameDefinition,
	vars: Record<string, string>
): VariableIssue[] {
	const defs = new Map(game.variables.map((v) => [v.key, v]));
	const issues: VariableIssue[] = [];
	for (const [key, value] of Object.entries(vars)) {
		const def = defs.get(key);
		const message = def ? checkValue(def, value) : "Unknown variable";
		if (message) {
			issues.push({ key, message });
		}
	}
	return issues;
}

/**
 * {@link validateVariables} for a new server: every `required` variable of
 * the game (the start command of "bring your own game") must also be given.
 */
export function validateNewVariables(
	game: GameDefinition,
	vars: Record<string, string>
): VariableIssue[] {
	const issues = validateVariables(game, vars);
	for (const def of game.variables) {
		if (def.required && !(def.key in vars) && !def.default) {
			issues.push({ key: def.key, message: REQUIRED_VALUE_MESSAGE });
		}
	}
	return issues;
}

/**
 * A fresh `generate: "random32"` value (32 base64url characters, v3 H1).
 * Never starts with `-`, so it is safe inside a launch argument string.
 */
export function generateSecretValue(): string {
	return launchSafeSecret(
		randomBytes(GENERATED_SECRET_BYTES).toString("base64url")
	);
}

/**
 * Fill every `generate` variable of `game` that has no (or a weak) value
 * with a fresh random secret (v3 H1). Returns the new overrides and the keys
 * that were generated. Used on create, when a password is reset to its
 * default, and by the cs2/tf2 migration.
 */
export function fillGeneratedSecrets(
	game: GameDefinition,
	vars: Map<string, string> | Record<string, string> | null | undefined,
	generate: () => string = generateSecretValue
): { generated: string[]; variables: Record<string, string> } {
	const variables = toRecord(vars);
	const generated: string[] = [];
	for (const def of game.variables) {
		if (def.generate && isWeakSecret(variables[def.key])) {
			variables[def.key] = generate();
			generated.push(def.key);
		}
	}
	return { generated, variables };
}
