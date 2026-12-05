/**
 * Egg importer (command line).
 *
 *   bun scripts/import-egg.ts <egg.json> --id <slug> [--out <file>]
 *       [--repo <https url> --path <path in repo> --commit <40 hex>
 *        --licence <SPDX id> --copyright "<copyright line>"]
 *
 * Reads a Pterodactyl egg (PTDL_v2 JSON) and prints a draft game template
 * of kind "steam" on stdout (or writes it to --out, never over an existing
 * file), and the list of what a person must check on stderr. Exit 2 when
 * the egg is refused.
 *
 * The egg's install script is read only to find the Steam app id and to
 * check that it is the standard SteamCMD script. It is never run and never
 * stored. The mapping itself is `importEgg` in
 * packages/shared/src/egg-import.ts (no file access there).
 *
 * The draft is not a finished template. Finish it by hand, save it as
 * packages/shared/src/templates/<id>.json and run
 * `bun scripts/build-game-templates.ts`, which checks every rule.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";

import {
	type EggImportOptions,
	type EggImportResult,
	importEgg,
} from "../packages/shared/src/egg-import";

/**
 * Largest egg file that is read. Real eggs have a few KB; a bigger file is
 * refused before it is read, so a wrong path cannot fill the memory.
 */
export const EGG_MAX_BYTES = 512 * 1024;

const OPTION_NAMES = [
	"id",
	"out",
	"repo",
	"path",
	"commit",
	"licence",
	"copyright",
] as const;
type OptionName = (typeof OPTION_NAMES)[number];

export interface ImportEggArgs {
	file: string;
	options: Partial<Record<OptionName, string>>;
}

/** Parse the command line. Throws an Error with a message for the user. */
export function parseImportEggArgs(argv: readonly string[]): ImportEggArgs {
	const options: Partial<Record<OptionName, string>> = {};
	const files: string[] = [];
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index] ?? "";
		if (!arg.startsWith("--")) {
			files.push(arg);
			continue;
		}
		const name = OPTION_NAMES.find((option) => `--${option}` === arg);
		const value = argv[index + 1];
		if (!name) {
			throw new Error(`Unknown option ${arg}`);
		}
		if (value === undefined || value.startsWith("--")) {
			throw new Error(`Option ${arg} needs a value`);
		}
		options[name] = value;
		index += 1;
	}
	const [file] = files;
	if (files.length !== 1 || !file) {
		throw new Error("Give exactly one egg file");
	}
	if (!options.id) {
		throw new Error("Give the id of the new game with --id <slug>");
	}
	return { file, options };
}

/** The `source` block of the draft, when every part of it was given. */
export function sourceFromArgs(
	options: ImportEggArgs["options"]
): EggImportOptions["source"] {
	const { commit, copyright, licence, path, repo } = options;
	const given = [commit, copyright, licence, path, repo].filter(
		(value) => value !== undefined
	).length;
	if (given === 0) {
		return;
	}
	if (!(commit && copyright && licence && path && repo)) {
		throw new Error(
			"Give all of --repo, --path, --commit, --licence and --copyright, or none of them"
		);
	}
	return { commit, copyright, licence, path, repo };
}

/**
 * The text of the egg file at `file`. Throws an Error with a message for
 * the user when it is not a file or is larger than {@link EGG_MAX_BYTES}.
 */
export function readEggFile(file: string): string {
	const stats = statSync(file);
	if (!stats.isFile()) {
		throw new Error(`${file} is not a file`);
	}
	if (stats.size > EGG_MAX_BYTES) {
		throw new Error(
			`${file} has ${stats.size} bytes, an egg has at most ${EGG_MAX_BYTES}`
		);
	}
	return readFileSync(file, "utf8");
}

/** Import the egg in `text` (the content of an egg file). */
export function importEggText(
	text: string,
	args: ImportEggArgs
): EggImportResult {
	if (Buffer.byteLength(text, "utf8") > EGG_MAX_BYTES) {
		return {
			ok: false,
			reasons: [`the file is larger than ${EGG_MAX_BYTES} bytes`],
		};
	}
	let egg: unknown;
	try {
		egg = JSON.parse(text);
	} catch {
		return { ok: false, reasons: ["the file is not JSON"] };
	}
	const source = sourceFromArgs(args.options);
	return importEgg(egg, {
		id: args.options.id ?? "",
		...(source ? { source } : {}),
	});
}

/** A copy of a JSON value with the keys of every object in order. */
function sortedKeys(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(sortedKeys);
	}
	if (value !== null && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([key, entry]) => [key, sortedKeys(entry)])
		);
	}
	return value;
}

/** The draft as the text of a template file (tabs, keys in order). */
export function draftText(draft: Record<string, unknown>): string {
	return `${JSON.stringify(sortedKeys(draft), null, "\t")}\n`;
}

/**
 * Writes the draft to `out`, never over an existing file: the write (flag
 * `wx`) fails when `out` exists, also when it appears between a check and
 * the write. Returns false in that case; other write errors throw.
 */
export function writeDraftFile(out: string, text: string): boolean {
	try {
		writeFileSync(out, text, { flag: "wx" });
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			return false;
		}
		throw error;
	}
}

function main(argv: readonly string[]): number {
	let args: ImportEggArgs;
	let result: EggImportResult;
	try {
		args = parseImportEggArgs(argv);
		result = importEggText(readEggFile(args.file), args);
	} catch (error) {
		process.stderr.write(
			`${error instanceof Error ? error.message : String(error)}\n`
		);
		return 1;
	}
	if (!result.ok) {
		process.stderr.write(
			`Refused: this egg needs a person.\n${result.reasons.map((reason) => `- ${reason}`).join("\n")}\n`
		);
		return 2;
	}
	const text = draftText(result.draft);
	const { out } = args.options;
	if (out && !writeDraftFile(out, text)) {
		process.stderr.write(`${out} exists already; it was not overwritten\n`);
		return 1;
	}
	if (!out) {
		process.stdout.write(text);
	}
	process.stderr.write(
		`Draft written${out ? ` to ${out}` : ""}. Check by hand:\n${result.checkByHand.map((note) => `- ${note}`).join("\n")}\n`
	);
	return 0;
}

if (import.meta.main) {
	process.exit(main(process.argv.slice(2)));
}
