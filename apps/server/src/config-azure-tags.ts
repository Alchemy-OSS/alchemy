import { checkEnv as check, splitList } from "./config-values";

/**
 * The operator's Azure tags (`AZURE_RESOURCE_TAGS`, `AZURE_NODE_ID_TAG`,
 * `AZURE_GUARD_TAG`), parsed and checked against Azure's tag rules once,
 * at boot. Tag names are case-insensitive in Azure, so every comparison
 * here is too.
 */

/** Most entries of `AZURE_RESOURCE_TAGS`. */
export const AZURE_MAX_OPERATOR_TAGS = 10;
/** Azure: a tag name is 1 to 512 characters without `< > % & \ ? /`. */
const TAG_NAME_MAX_CHARS = 512;
/** Azure: a tag value is at most 256 characters. */
const TAG_VALUE_MAX_CHARS = 256;
const TAG_NAME_FORBIDDEN = /[<>%&\\?/]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Prefixes Azure keeps for itself. */
const AZURE_RESERVED_PREFIXES = ["azure", "microsoft", "windows"] as const;
/** Prefix of the tags Alchemy sets itself (`alchemy-managed`, `alchemy-node-id`). */
export const ALCHEMY_TAG_PREFIX = "alchemy";

/** Why `name` cannot be a tag name the operator sets; null when it can. */
export function azureTagNameProblem(name: string): string | null {
	if (name.length === 0 || name.length > TAG_NAME_MAX_CHARS) {
		return `must be 1 to ${TAG_NAME_MAX_CHARS} characters`;
	}
	if (TAG_NAME_FORBIDDEN.test(name) || CONTROL_CHARS.test(name)) {
		return "must not contain < > % & \\ ? / or control characters";
	}
	const lower = name.toLowerCase();
	if (AZURE_RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
		return `must not start with ${AZURE_RESERVED_PREFIXES.join(", ")} (reserved by Azure)`;
	}
	if (lower.startsWith(ALCHEMY_TAG_PREFIX)) {
		return `must not start with ${ALCHEMY_TAG_PREFIX} (Alchemy's own tags)`;
	}
	return null;
}

/** A tag name from the env (`AZURE_NODE_ID_TAG`, `AZURE_GUARD_TAG`); throws with the variable's name. */
export function parseAzureTagName(raw: string, env: string): string {
	const problem = azureTagNameProblem(raw);
	check(problem === null, env, `is not a tag name: it ${problem}`);
	return raw;
}

/**
 * `AZURE_RESOURCE_TAGS="<name>=<value>,..."`: tags put on every resource
 * the driver creates. At most {@link AZURE_MAX_OPERATOR_TAGS}, each name
 * once (whatever its case); a value cannot hold a comma (the list
 * separator) and may be empty.
 */
export function parseAzureResourceTags(
	raw: string | null,
	env: string
): Record<string, string> {
	const entries = splitList(raw);
	check(
		entries.length <= AZURE_MAX_OPERATOR_TAGS,
		env,
		`has ${entries.length} tags, at most ${AZURE_MAX_OPERATOR_TAGS} are allowed`
	);
	const tags: Record<string, string> = {};
	const seen = new Set<string>();
	for (const entry of entries) {
		const index = entry.indexOf("=");
		check(index > 0, env, 'entries are "<name>=<value>"');
		const name = entry.slice(0, index).trim();
		const value = entry.slice(index + 1).trim();
		const problem = azureTagNameProblem(name);
		check(
			problem === null,
			env,
			`has the tag name "${name}", which ${problem}`
		);
		check(
			value.length <= TAG_VALUE_MAX_CHARS && !CONTROL_CHARS.test(value),
			env,
			`has a value for "${name}" that is over ${TAG_VALUE_MAX_CHARS} characters or holds control characters`
		);
		check(
			!seen.has(name.toLowerCase()),
			env,
			`names the tag "${name}" twice (tag names are case-insensitive)`
		);
		seen.add(name.toLowerCase());
		tags[name] = value;
	}
	return tags;
}

/**
 * Tag layers merged the way Azure reads names (case-insensitive): a later
 * layer replaces an earlier layer's tag of the same name, whatever its case.
 */
export function mergeAzureTags(
	...layers: readonly Readonly<Record<string, string>>[]
): Record<string, string> {
	const merged = new Map<string, [string, string]>();
	for (const layer of layers) {
		for (const [name, value] of Object.entries(layer)) {
			merged.set(name.toLowerCase(), [name, value]);
		}
	}
	return Object.fromEntries(merged.values());
}

/** The value of tag `name` among `tags`, found whatever the case of its name. */
export function azureTagValue(
	tags: Readonly<Record<string, unknown>> | null | undefined,
	name: string
): string | null {
	const wanted = name.toLowerCase();
	for (const [key, value] of Object.entries(tags ?? {})) {
		if (key.toLowerCase() === wanted && typeof value === "string") {
			return value;
		}
	}
	return null;
}
