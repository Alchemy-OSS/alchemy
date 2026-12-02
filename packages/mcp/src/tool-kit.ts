import { z } from "zod";
import type { AlchemyApi } from "./api";
import { describeIssues, RefusedError } from "./refusal";
import { cleanLine, LIMITS, type ToolOutput } from "./safety";

/**
 * What every hand-written tool is built from: the tool shape, `define`
 * (strict arguments), the small readers that check an API answer again at
 * run time, and the argument schemas the tools share.
 */

/** `read` tools are always on; `action` tools need `ALCHEMY_MCP_ACTIONS=1`. */
export type ToolKind = "action" | "read";

/** What a client is told about a tool. */
export interface Tool {
	/** Says plainly what the tool reads or changes. */
	description: string;
	/** True when the change cannot be taken back with another tool call. */
	destructive: boolean;
	/** True when calling it twice with the same input changes nothing more. */
	idempotent: boolean;
	/** The arguments, as an object of zod fields. */
	input: Record<string, z.ZodType>;
	kind: ToolKind;
	name: string;
	/**
	 * True when the tool spends money. Offered only with actions and
	 * `ALCHEMY_MCP_PURCHASES=1` both on.
	 */
	purchase: boolean;
	title: string;
}

export const SERVER_ID = /^[a-f0-9]{24}$/i;
const LEADING_SLASHES = /^\/+/;
const TRAILING_SLASHES = /\/+$/;
const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * BYTES_PER_MB;
/** Longest status, game id, plan id or other short word shown. */
export const ENUM_CHARS = 40;
/** Longest address or host name shown. */
export const ADDRESS_CHARS = 255;

/** What a tool may use while it runs. */
export interface Runtime {
	api: AlchemyApi;
	catalog: () => Promise<Record<string, unknown>>;
	/** Keys of the game's secret variables; null when they are not known. */
	secretKeys: (gameId: unknown) => Promise<ReadonlySet<string> | null>;
}

export interface InternalTool extends Tool {
	execute: (args: unknown, runtime: Runtime) => Promise<ToolOutput>;
}

interface Definition<Shape extends Record<string, z.ZodType>>
	extends Omit<Tool, "destructive" | "idempotent" | "input" | "purchase"> {
	destructive?: boolean;
	idempotent?: boolean;
	input: Shape;
	run: (
		args: z.output<z.ZodObject<Shape>>,
		runtime: Runtime
	) => Promise<ToolOutput>;
}

export function define<Shape extends Record<string, z.ZodType>>(
	definition: Definition<Shape>
): InternalTool {
	// Strict: an argument the tool does not know (a key, a URL) is refused.
	const schema = z.strictObject(definition.input);
	return {
		description: definition.description,
		destructive: definition.destructive ?? false,
		execute(args, runtime) {
			const parsed = schema.safeParse(args ?? {});
			if (!parsed.success) {
				throw new RefusedError(describeIssues(parsed.error), "bad_arguments");
			}
			return definition.run(
				parsed.data as z.output<z.ZodObject<Shape>>,
				runtime
			);
		},
		idempotent: definition.idempotent ?? false,
		input: definition.input,
		kind: definition.kind,
		name: definition.name,
		purchase: false,
		title: definition.title,
	};
}

// ---- Small readers: an API answer is checked again at run time -------------

export function items<T>(value: readonly T[] | null | undefined): T[] {
	return Array.isArray(value)
		? value.filter((item) => typeof item === "object" && item !== null)
		: [];
}

export function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A cleaned one-line text, or null when there is none. */
export function line(value: unknown, maxChars: number = LIMITS.nameChars) {
	return value === null || value === undefined
		? null
		: cleanLine(value, maxChars);
}

export function isoTime(milliseconds: unknown): string | null {
	const value = num(milliseconds);
	if (value === null) {
		return null;
	}
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function megabytes(bytes: unknown): number | null {
	const value = num(bytes);
	return value === null ? null : Math.round(value / BYTES_PER_MB);
}

export function gigabytes(bytes: unknown): number | null {
	const value = num(bytes);
	return value === null ? null : Math.round((value / BYTES_PER_GB) * 10) / 10;
}

export function moreNote(shown: number, total: number, what: string) {
	return total > shown
		? `Only the first ${shown} of ${total} ${what} are shown.`
		: undefined;
}

export function hasControlCharacters(text: string): boolean {
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		if (code < 0x20 || code === 0x7f) {
			return true;
		}
	}
	return false;
}

/**
 * A path inside the server's data folder: `/` between parts, no leading
 * `/`, no `..`. The API checks paths again; this keeps obvious escapes from
 * ever being sent.
 */
export function normalizePath(raw: string, allowRoot: boolean): string {
	if (hasControlCharacters(raw)) {
		throw new RefusedError("The path holds a character that is not allowed.");
	}
	const path = raw
		.trim()
		.replaceAll("\\", "/")
		.replace(LEADING_SLASHES, "")
		.replace(TRAILING_SLASHES, "");
	const parts = path === "" ? [] : path.split("/");
	if (parts.some((part) => part === ".." || part === "." || part === "")) {
		throw new RefusedError(
			'The path must stay inside the server\'s files: no "..", no "." and no empty parts.'
		);
	}
	if (path === "" && !allowRoot) {
		throw new RefusedError("Give the path of a file.");
	}
	return path;
}

// ---- Arguments ---------------------------------------------------------------

export const serverId = z
	.string()
	.regex(SERVER_ID, "Use a server id from list_servers.")
	.describe("The id of the server, as given by list_servers.");

export const filePath = z
	.string()
	.max(LIMITS.filePathChars)
	.describe(
		'Path inside the server\'s files, with "/" between folders, for example "server.properties" or "plugins/Essentials/config.yml".'
	);
