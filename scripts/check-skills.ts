/**
 * Agent Skills in `skills/` (https://agentskills.io/specification).
 *
 *   bun scripts/check-skills.ts     exit 1 with every problem found
 *
 * Rules for each `skills/<folder>/SKILL.md`:
 * - YAML front matter first, with `name` equal to the folder name (1 to 64
 *   characters, lowercase letters, digits and single hyphens, no hyphen at
 *   either end) and `description` of 1 to 1024 characters. Other keys only
 *   from the spec: license, compatibility (at most 500 characters), metadata,
 *   allowed-tools.
 * - No em dash, no trial or free tier wording.
 * - Every MCP tool name, error code, `ALCHEMY_*` variable, `alchemy-sdk`
 *   command and permission the skill writes in code is listed in
 *   `skills/tool-names.txt`.
 *
 * The list itself is checked against the source once the packages are in the
 * tree (see the header of tool-names.txt): entries from eng/sdk against
 * packages/mcp and packages/sdk, `main` entries against packages/shared and
 * the docs, `pending:<path>` entries once <path> exists.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..");
export const SKILLS_DIR = join(ROOT, "skills");
export const TOOL_NAMES_FILE = join(SKILLS_DIR, "tool-names.txt");

export const NAME_KINDS = ["cli", "code", "env", "permission", "tool"] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export interface ListedName {
	kind: NameKind;
	line: number;
	name: string;
	source: string;
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_KEYS = new Set([
	"allowed-tools",
	"compatibility",
	"description",
	"license",
	"metadata",
	"name",
]);
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const TOP_LEVEL_KEY = /^([A-Za-z][\w-]*):(?:\s+(.*))?$/;
const INDENTED = /^\s+\S/;
const QUOTED = /^(["'])([\s\S]*)\1$/;
const FENCE = /^```[^\n]*\n([\s\S]*?)^```/gm;
const INLINE_CODE = /`([^`\n]+)`/g;
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const ENV_NAME = /ALCHEMY_[A-Z0-9_]*[A-Z0-9]/g;
const CLI_COMMAND = /\balchemy-sdk ([a-z]+)\b/g;
const PERMISSION = /^[a-z]+\.[a-z_]+$/;
/** `x.y` tokens that are file names, not permissions. */
const FILE_EXTENSIONS = new Set(["json", "md", "toml", "ts", "txt", "yml"]);
const EM_DASH = /—/;
const TRIAL_WORDING = /\b(?:free trial|trial|free tier)\b/i;
const LIST_LINE = /^(\S+)\s+(\S+)\s+(\S+)$/;
const PENDING = /^pending:(.+)$/;
const LINE_BREAK = /\r?\n/;

export interface FrontMatter {
	keys: Map<string, string>;
	problems: string[];
}

/** The top-level keys of a SKILL.md front matter (single-line values). */
export function parseFrontMatter(text: string): FrontMatter {
	const match = FRONT_MATTER.exec(text);
	const keys = new Map<string, string>();
	if (!match) {
		return { keys, problems: ["no YAML front matter at the top"] };
	}
	const problems: string[] = [];
	let last = "";
	for (const line of (match[1] ?? "").split(LINE_BREAK)) {
		if (line.trim() === "" || line.trimStart().startsWith("#")) {
			continue;
		}
		if (INDENTED.test(line)) {
			if (last !== "metadata") {
				problems.push(
					`"${last || line.trim()}" spans lines; keep it on one line`
				);
			}
			continue;
		}
		const [, key, value] = TOP_LEVEL_KEY.exec(line) ?? [];
		if (!key) {
			problems.push(`cannot read front matter line "${line}"`);
			continue;
		}
		last = key;
		keys.set(key, (value ?? "").trim().replace(QUOTED, "$2"));
	}
	return { keys, problems };
}

/** Problems with the front matter of the skill in `folder`. */
export function checkFrontMatter(folder: string, text: string): string[] {
	const { keys, problems } = parseFrontMatter(text);
	const name = keys.get("name") ?? "";
	const description = keys.get("description") ?? "";
	if (!keys.has("name")) {
		problems.push("name is missing");
	} else if (name !== folder) {
		problems.push(`name "${name}" differs from the folder "${folder}"`);
	}
	if (keys.has("name") && (name.length > 64 || !SKILL_NAME.test(name))) {
		problems.push(
			`name "${name}" must be 1 to 64 lowercase letters, digits and single hyphens`
		);
	}
	if (description.length === 0) {
		problems.push("description is missing or empty");
	} else if (description.length > 1024) {
		problems.push(
			`description is ${description.length} characters (at most 1024)`
		);
	}
	const compatibility = keys.get("compatibility");
	if (compatibility !== undefined && compatibility.length > 500) {
		problems.push("compatibility is over 500 characters");
	}
	for (const key of keys.keys()) {
		if (!ALLOWED_KEYS.has(key)) {
			problems.push(
				`front matter key "${key}" is not in the Agent Skills spec`
			);
		}
	}
	return problems;
}

export interface NamesUsed {
	cli: Set<string>;
	code: Set<string>;
	env: Set<string>;
	permission: Set<string>;
}

/**
 * Names a skill writes in code: snake_case tokens in inline code (tools,
 * error codes), `ALCHEMY_*` anywhere in code, `alchemy-sdk <command>` in
 * code, and `x.y` permissions in inline code.
 */
export function namesUsed(text: string): NamesUsed {
	const used: NamesUsed = {
		cli: new Set(),
		code: new Set(),
		env: new Set(),
		permission: new Set(),
	};
	const fenced = [...text.matchAll(FENCE)].map((match) => match[1] ?? "");
	const prose = text.replace(FENCE, "");
	const inline = [...prose.matchAll(INLINE_CODE)].map(
		(match) => match[1] ?? ""
	);
	for (const token of inline) {
		const trimmed = token.trim();
		if (SNAKE.test(trimmed)) {
			used.code.add(trimmed);
		}
		const [head, tail] = trimmed.split(".");
		if (
			PERMISSION.test(trimmed) &&
			head &&
			tail &&
			!FILE_EXTENSIONS.has(tail)
		) {
			used.permission.add(trimmed);
		}
	}
	for (const code of [...fenced, ...inline]) {
		for (const match of code.matchAll(ENV_NAME)) {
			used.env.add(match[0]);
		}
		for (const match of code.matchAll(CLI_COMMAND)) {
			if (match[1]) {
				used.cli.add(match[1]);
			}
		}
	}
	return used;
}

/** Parse tool-names.txt. Problems name the line. */
export function parseToolNames(text: string): {
	names: ListedName[];
	problems: string[];
} {
	const names: ListedName[] = [];
	const problems: string[] = [];
	const seen = new Set<string>();
	text.split(LINE_BREAK).forEach((raw, index) => {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) {
			return;
		}
		const match = LIST_LINE.exec(line);
		const kind = match?.[1] as NameKind | undefined;
		if (!(match && kind && NAME_KINDS.includes(kind))) {
			problems.push(
				`tool-names.txt line ${index + 1}: "${line}" is not "<kind> <name> <source>"`
			);
			return;
		}
		const name = match[2] ?? "";
		const source = match[3] ?? "";
		const id = `${kind} ${name}`;
		if (seen.has(id)) {
			problems.push(`tool-names.txt line ${index + 1}: ${id} is listed twice`);
		}
		seen.add(id);
		if (
			!(
				source === "main" ||
				source.startsWith("eng/sdk@") ||
				PENDING.test(source)
			)
		) {
			problems.push(
				`tool-names.txt line ${index + 1}: unknown source "${source}"`
			);
		}
		names.push({ kind, line: index + 1, name, source });
	});
	return { names, problems };
}

/** Names a skill uses that tool-names.txt does not list. */
export function unlistedNames(
	used: NamesUsed,
	names: readonly ListedName[]
): string[] {
	const listed = (kinds: readonly NameKind[]) =>
		new Set(
			names
				.filter((entry) => kinds.includes(entry.kind))
				.map((entry) => entry.name)
		);
	const tokens = listed(["tool", "code"]);
	const problems: string[] = [];
	const report = (label: string, values: Set<string>, known: Set<string>) => {
		for (const value of values) {
			if (!known.has(value)) {
				problems.push(`${label} "${value}" is not in skills/tool-names.txt`);
			}
		}
	};
	report("tool or code", used.code, tokens);
	report("variable", used.env, listed(["env"]));
	report("alchemy-sdk command", used.cli, listed(["cli"]));
	report("permission", used.permission, listed(["permission"]));
	return problems;
}

/** Every SKILL.md under skills/, as [folder, text], by folder name. */
export function readSkills(dir = SKILLS_DIR): [string, string][] {
	return readdirSync(dir)
		.sort()
		.filter((entry) => statSync(join(dir, entry)).isDirectory())
		.filter((entry) => existsSync(join(dir, entry, "SKILL.md")))
		.map((entry) => [
			entry,
			readFileSync(join(dir, entry, "SKILL.md"), "utf8"),
		]);
}

/** Problems of one skill: front matter, style, unlisted names. */
export function checkSkill(
	folder: string,
	text: string,
	names: readonly ListedName[]
): string[] {
	const problems = checkFrontMatter(folder, text);
	if (EM_DASH.test(text)) {
		problems.push("has an em dash");
	}
	if (TRIAL_WORDING.test(text)) {
		problems.push("mentions a trial or free tier (there is none)");
	}
	problems.push(...unlistedNames(namesUsed(text), names));
	return problems.map((problem) => `skills/${folder}: ${problem}`);
}

function readTree(dir: string, keep: (path: string) => boolean): string {
	if (!existsSync(dir)) {
		return "";
	}
	const parts: string[] = [];
	for (const entry of readdirSync(dir, { recursive: true }) as string[]) {
		const path = join(dir, entry);
		if (keep(entry) && statSync(path).isFile()) {
			parts.push(readFileSync(path, "utf8"));
		}
	}
	return parts.join("\n");
}

const TS_FILE = (path: string) =>
	path.endsWith(".ts") && !path.endsWith(".test.ts");
const POWER_TOOL = /^(start|stop|restart)_server$/;
/** The MCP server builds its power tools from this template literal. */
const POWER_TEMPLATE = /`\$\{method\}_server`/;

/** Whether `name` of `kind` appears in the given source text. */
export function nameInSource(
	kind: NameKind,
	name: string,
	source: string
): boolean {
	if (kind === "cli") {
		return new RegExp(`^\\s{2}(?:[a-z]+ \\| )*${name}\\b`, "m").test(source);
	}
	if (source.includes(`"${name}"`)) {
		return true;
	}
	const power = POWER_TOOL.exec(name);
	return Boolean(
		kind === "tool" &&
			power &&
			POWER_TEMPLATE.test(source) &&
			source.includes(`"${power[1]}"`)
	);
}

export interface SourceCheck {
	/** Entries whose source is not in this tree yet, by source. */
	notYetCheckable: Map<string, string[]>;
	problems: string[];
}

type CachedText = (key: string, read: () => string) => string;

/**
 * The source text an entry is checked against, or null while the code it
 * comes from is not in the tree at `root` yet.
 */
function sourceTextFor(
	entry: ListedName,
	root: string,
	text: CachedText
): string | null {
	const mcp = join(root, "packages/mcp/src");
	const sdk = join(root, "packages/sdk/src");
	if (entry.source.startsWith("eng/sdk@")) {
		if (entry.kind === "cli") {
			const cli = join(sdk, "cli.ts");
			return existsSync(cli)
				? text("cli", () => readFileSync(cli, "utf8"))
				: null;
		}
		return existsSync(mcp)
			? text(
					"mcp+sdk",
					() => `${readTree(mcp, TS_FILE)}\n${readTree(sdk, TS_FILE)}`
				)
			: null;
	}
	if (entry.source === "main") {
		const docs = join(root, "apps/fumadocs/content/docs");
		return text("main", () =>
			[
				readTree(join(root, "packages/shared/src"), TS_FILE),
				readTree(
					docs,
					(path) => path.endsWith(".mdx") && !path.startsWith("ai-agents")
				),
			].join("\n")
		);
	}
	const pendingPath = PENDING.exec(entry.source)?.[1] ?? "";
	if (!existsSync(join(root, pendingPath))) {
		return null;
	}
	const pkg = pendingPath.split("/").slice(0, 2).join("/");
	return text(pkg, () => readTree(join(root, pkg, "src"), TS_FILE));
}

/** Check the list against the code that is in the tree at `root`. */
export function checkListAgainstSource(
	names: readonly ListedName[],
	root = ROOT
): SourceCheck {
	const cache = new Map<string, string>();
	const text: CachedText = (key, read) => {
		if (!cache.has(key)) {
			cache.set(key, read());
		}
		return cache.get(key) ?? "";
	};
	const notYetCheckable = new Map<string, string[]>();
	const problems: string[] = [];
	const later = (source: string, name: string) => {
		notYetCheckable.set(source, [...(notYetCheckable.get(source) ?? []), name]);
	};
	for (const entry of names) {
		const where = `tool-names.txt line ${entry.line}: ${entry.kind} ${entry.name}`;
		const haystack = sourceTextFor(entry, root, text);
		if (haystack === null) {
			later(entry.source, entry.name);
			continue;
		}
		const found =
			entry.source === "main"
				? new RegExp(`\\b${entry.name.replace(".", "\\.")}\\b`).test(haystack)
				: nameInSource(entry.kind, entry.name, haystack);
		if (!found) {
			problems.push(`${where} is not in the source (${entry.source})`);
		}
	}
	return { notYetCheckable, problems };
}

/** Run every check on the repository. */
export function runSkillsCheck(root = ROOT): {
	notYetCheckable: Map<string, string[]>;
	problems: string[];
	skills: string[];
} {
	const list = parseToolNames(
		readFileSync(join(root, "skills/tool-names.txt"), "utf8")
	);
	const skills = readSkills(join(root, "skills"));
	const problems = [...list.problems];
	for (const [folder, text] of skills) {
		problems.push(...checkSkill(folder, text, list.names));
	}
	const source = checkListAgainstSource(list.names, root);
	problems.push(...source.problems);
	return {
		notYetCheckable: source.notYetCheckable,
		problems,
		skills: skills.map(([folder]) => folder),
	};
}

if (import.meta.main) {
	const result = runSkillsCheck();
	console.log(`Skills: ${result.skills.join(", ")}`);
	for (const [source, entries] of result.notYetCheckable) {
		console.log(
			`Not checkable yet (${source} not in this tree): ${entries.join(", ")}`
		);
	}
	if (result.problems.length > 0) {
		console.error(result.problems.join("\n"));
		process.exit(1);
	}
	console.log("All skills pass.");
}
