import { z } from "zod";
import type { AlchemyApi, RouteMethod } from "./api";
import { describeIssues, RefusedError } from "./refusal";
import {
	cleanLine,
	HIDDEN,
	LIMITS,
	maskVariables,
	type ToolOutput,
} from "./safety";
import { hasControlCharacters } from "./tool-kit";

/**
 * Tools made from the API's route table. `generated/tools.ts` holds one
 * {@link RouteToolSpec} per route an API key may call (written by
 * `bun run generate`); this file turns a spec into a tool and keeps the
 * same rules as the hand-written tools: strict arguments, cleaned answers,
 * secrets hidden.
 */

export interface RouteToolSpec {
	/** Input field that holds the whole request body, when it is not spread. */
	bodyField?: string;
	/** Input fields sent in the JSON body (spread form). */
	bodyFields?: readonly string[];
	description: string;
	destructive: boolean;
	/** The route takes a JSON body (sent as `{}` when no field is given). */
	hasBody: boolean;
	/** Input field sent as the `Idempotency-Key` header. */
	idempotencyField?: string;
	idempotent: boolean;
	input: Record<string, z.ZodType>;
	kind: "action" | "read";
	method: RouteMethod;
	name: string;
	/** Path parameter -> input field. */
	params: Readonly<Record<string, string>>;
	path: string;
	purchase: boolean;
	/** Input fields sent in the query string. */
	queryFields?: readonly string[];
	/** Answer fields (dotted paths) that hold a secret shown only once. */
	secretFields: readonly string[];
	title: string;
}

/** A tool made from a route, before the toolbox adds its own rules. */
export interface RouteTool {
	description: string;
	destructive: boolean;
	execute: (args: unknown, api: AlchemyApi) => Promise<ToolOutput>;
	idempotent: boolean;
	input: Record<string, z.ZodType>;
	kind: "action" | "read";
	name: string;
	purchase: boolean;
	title: string;
}

const PATH_VALUE_CHARS = 200;
/** Answer field names whose values are never shown (unless a secret field). */
const SECRET_KEY =
	/password|passwd|secret|token|api_?key|private_?key|credential|rcon/i;
const ANSWER_DEPTH = 8;
const ANSWER_ITEMS = 100;
const ANSWER_TEXT_CHARS = 2000;

/** Any other path parameter: one plain segment, never `..` or a slash. */
export function pathParamInput(description: string) {
	return z.string().min(1).max(PATH_VALUE_CHARS).describe(description);
}

/** A path value that cannot climb out of its place in the URL. */
function checkPathValue(field: string, value: string): string {
	if (
		value === "." ||
		value === ".." ||
		value.includes("/") ||
		value.includes("\\") ||
		hasControlCharacters(value)
	) {
		throw new RefusedError(
			`${field} must be one plain value: no "/", no "\\", no ".." and no control characters.`,
			"bad_arguments"
		);
	}
	return value;
}

function pick(
	args: Record<string, unknown>,
	fields: readonly string[] | undefined
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const field of fields ?? []) {
		if (args[field] !== undefined) {
			out[field] = args[field];
		}
	}
	return out;
}

interface Shaped {
	cut: boolean;
	/** Secret values shown in this answer, and in no later one. */
	reveal: string[];
}

function joinPath(base: string, key: string): string {
	return base === "" ? key : `${base}.${key}`;
}

/**
 * The answer of the API made safe for an assistant: text cleaned and cut,
 * lists capped, values of secret-looking fields and of game variables
 * hidden. Fields named in `secretFields` are kept and collected in
 * `shaped.reveal`, so the toolbox hides them from every later answer.
 */
function shape(
	value: unknown,
	path: string,
	depth: number,
	secretFields: ReadonlySet<string>,
	shaped: Shaped
): unknown {
	if (typeof value === "string") {
		if (secretFields.has(path)) {
			shaped.reveal.push(value);
			return cleanLine(value, ANSWER_TEXT_CHARS);
		}
		return cleanLine(value, ANSWER_TEXT_CHARS, true);
	}
	if (
		value === null ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return value;
	}
	if (depth >= ANSWER_DEPTH) {
		shaped.cut = true;
		return "[left out: nested too deep]";
	}
	if (Array.isArray(value)) {
		if (value.length > ANSWER_ITEMS) {
			shaped.cut = true;
		}
		return value
			.slice(0, ANSWER_ITEMS)
			.map((item) => shape(item, path, depth + 1, secretFields, shaped));
	}
	if (typeof value !== "object") {
		return null;
	}
	return shapeObject(value, path, depth, secretFields, shaped);
}

/** The fields of one object in an answer, see {@link shape}. */
function shapeObject(
	value: object,
	path: string,
	depth: number,
	secretFields: ReadonlySet<string>,
	shaped: Shaped
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [rawKey, child] of Object.entries(value)) {
		const key = cleanLine(rawKey, LIMITS.nameChars);
		const childPath = joinPath(path, rawKey);
		if (rawKey === "variables" && typeof child === "object" && child) {
			// The catalog says which variables are secret; here it is not read.
			out[key] = maskVariables(child, null);
		} else if (SECRET_KEY.test(rawKey) && !secretFields.has(childPath)) {
			out[key] = child === null ? null : HIDDEN;
		} else {
			out[key] = shape(child, childPath, depth + 1, secretFields, shaped);
		}
	}
	return out;
}

const SECRET_NOTE =
	"This answer holds a secret that is shown only this once. Give it to the user now and do not repeat it later; it is never shown again and is not logged.";

/** One tool over one route. */
export function routeTool(spec: RouteToolSpec): RouteTool {
	// Strict: an argument the tool does not know (a key, a URL) is refused.
	const schema = z.strictObject(spec.input);
	const secretFields = new Set(spec.secretFields);
	return {
		description: spec.description,
		destructive: spec.destructive,
		async execute(rawArgs, api) {
			const parsed = schema.safeParse(rawArgs ?? {});
			if (!parsed.success) {
				throw new RefusedError(describeIssues(parsed.error), "bad_arguments");
			}
			const args = parsed.data as Record<string, unknown>;
			const params: Record<string, string> = {};
			for (const [param, field] of Object.entries(spec.params)) {
				params[param] = checkPathValue(field, String(args[field] ?? ""));
			}
			let body: unknown;
			if (spec.bodyField) {
				body = args[spec.bodyField] ?? {};
			} else if (spec.hasBody) {
				body = pick(args, spec.bodyFields);
			}
			const query = pick(args, spec.queryFields);
			const key = spec.idempotencyField && args[spec.idempotencyField];
			const answer = await api.json(spec.method, spec.path, {
				body,
				...(typeof key === "string" && key !== ""
					? { headers: { "Idempotency-Key": key } }
					: {}),
				params,
				query: query as Record<string, string | number | boolean>,
			});
			const shaped: Shaped = { cut: false, reveal: [] };
			const result = shape(answer ?? { ok: true }, "", 0, secretFields, shaped);
			return {
				data: {
					note: shaped.cut
						? `Long lists were cut to ${ANSWER_ITEMS} items and deep parts were left out.`
						: undefined,
					result,
					secretNote: shaped.reveal.length > 0 ? SECRET_NOTE : undefined,
				},
				reveal: shaped.reveal,
				untrusted: ["result"],
			};
		},
		idempotent: spec.idempotent,
		input: spec.input,
		kind: spec.kind,
		name: spec.name,
		purchase: spec.purchase,
		title: spec.title,
	};
}
