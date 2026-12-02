/**
 * Path rules of the public file store. This is the security core of
 * everything that stores customer files for public download (community
 * sites now, FastDL later): a caller hands in a tenant and a path, and
 * neither may ever name anything outside `<root>/<tenant>/`.
 *
 * The rules refuse instead of repairing. A path that is not already clean
 * is an error, so two different inputs never land on the same object.
 */

/** Longest path, in characters. */
export const PUBLIC_PATH_MAX_CHARS = 512;
/** Longest single name (one path segment), in characters. */
export const PUBLIC_NAME_MAX_CHARS = 160;
/** Deepest folder nesting of a path. */
export const PUBLIC_PATH_MAX_SEGMENTS = 16;

export type PublicPathProblem =
	| "absolute"
	| "backslash"
	| "control_character"
	| "dot_segment"
	| "empty"
	| "empty_segment"
	| "hidden"
	| "reserved_character"
	| "reserved_name"
	| "too_deep"
	| "too_long"
	| "trailing_dot_or_space"
	| "not_normalized";

const PROBLEM_TEXT: Record<PublicPathProblem, string> = {
	absolute: "The path must be relative",
	backslash: "Back slashes are not allowed",
	control_character: "Control characters are not allowed",
	dot_segment: 'The path may not contain "." or ".." parts',
	empty: "The path is empty",
	empty_segment: "The path has an empty part",
	hidden: "Names may not start with a dot",
	not_normalized: "The name uses characters that have another spelling",
	reserved_character: 'The characters : * ? " < > | are not allowed',
	reserved_name: "That name is reserved",
	too_deep: "The path has too many folders",
	too_long: "The path or one of its names is too long",
	trailing_dot_or_space: "Names may not end with a dot or a space",
};

/** A path or tenant the store refuses. Never carries the offending input back in the message. */
export class PublicPathError extends Error {
	readonly problem: PublicPathProblem;

	constructor(problem: PublicPathProblem) {
		super(PROBLEM_TEXT[problem]);
		this.name = "PublicPathError";
		this.problem = problem;
	}
}

const FIRST_PRINTABLE = 32;
const DELETE = 127;
/** C1 controls end here (U+0080 to U+009F). */
const C1_START = 128;
const C1_END = 159;
/** Line and paragraph separators, and the marks that reorder or hide text. */
const INVISIBLE = new Set([
	0x20_28, 0x20_29, 0x20_0b, 0x20_0c, 0x20_0d, 0x20_0e, 0x20_0f, 0x20_2a,
	0x20_2b, 0x20_2c, 0x20_2d, 0x20_2e, 0x20_66, 0x20_67, 0x20_68, 0x20_69,
	0xfe_ff,
]);
/** Characters Windows gives a meaning to (drive letters, streams, wildcards). */
const RESERVED_CHARACTERS = new Set([":", "*", "?", '"', "<", ">", "|"]);
/** Device names Windows opens instead of a file, with or without an extension. */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

function hasControlCharacter(text: string): boolean {
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		if (
			code < FIRST_PRINTABLE ||
			code === DELETE ||
			(code >= C1_START && code <= C1_END) ||
			INVISIBLE.has(code)
		) {
			return true;
		}
	}
	return false;
}

function hasReservedCharacter(text: string): boolean {
	for (const char of text) {
		if (RESERVED_CHARACTERS.has(char)) {
			return true;
		}
	}
	return false;
}

function checkSegment(segment: string): void {
	if (segment === "") {
		throw new PublicPathError("empty_segment");
	}
	if (segment === "." || segment === "..") {
		throw new PublicPathError("dot_segment");
	}
	if (segment.startsWith(".")) {
		throw new PublicPathError("hidden");
	}
	if (segment.length > PUBLIC_NAME_MAX_CHARS) {
		throw new PublicPathError("too_long");
	}
	if (segment.endsWith(".") || segment.endsWith(" ")) {
		throw new PublicPathError("trailing_dot_or_space");
	}
	if (segment.startsWith(" ")) {
		throw new PublicPathError("trailing_dot_or_space");
	}
	if (hasReservedCharacter(segment)) {
		throw new PublicPathError("reserved_character");
	}
	if (RESERVED_NAME.test(segment)) {
		throw new PublicPathError("reserved_name");
	}
}

/**
 * Check a store path and return its segments. Throws {@link PublicPathError}
 * for anything that is not a clean relative path: empty, absolute, with a
 * back slash, a control or invisible character, a `.` or `..` part, an
 * empty part (`a//b`, a trailing slash), a name starting with a dot, a
 * name Windows treats specially, a name or path over the limits, or text
 * that is not in Unicode NFC form.
 *
 * The input is taken literally. It is never URL decoded here, so `%2e%2e`
 * is a harmless name made of six characters; callers decode a URL once,
 * before they call this.
 */
export function publicPathSegments(path: string): string[] {
	if (typeof path !== "string" || path === "") {
		throw new PublicPathError("empty");
	}
	if (path.length > PUBLIC_PATH_MAX_CHARS) {
		throw new PublicPathError("too_long");
	}
	// Checked on the whole string first, so no later step can be confused by them.
	if (hasControlCharacter(path)) {
		throw new PublicPathError("control_character");
	}
	if (path.includes("\\")) {
		throw new PublicPathError("backslash");
	}
	if (path.startsWith("/")) {
		throw new PublicPathError("absolute");
	}
	if (path.normalize("NFC") !== path) {
		throw new PublicPathError("not_normalized");
	}
	const segments = path.split("/");
	if (segments.length > PUBLIC_PATH_MAX_SEGMENTS) {
		throw new PublicPathError("too_deep");
	}
	for (const segment of segments) {
		checkSegment(segment);
	}
	return segments;
}

/** The checked path itself (it is returned unchanged: clean paths are already normal). */
export function normalizePublicPath(path: string): string {
	return publicPathSegments(path).join("/");
}

const TENANT_SEGMENT = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const TENANT_MAX_SEGMENTS = 3;

/**
 * Check a tenant prefix such as `sites/<serverId>`: one to three parts of
 * lowercase letters, digits and inner hyphens. Tenants are made by our own
 * code from ids, never from customer text; the check is here so a mistake
 * in a caller cannot widen the prefix.
 */
export function tenantSegments(tenant: string): string[] {
	if (typeof tenant !== "string" || tenant === "") {
		throw new PublicPathError("empty");
	}
	const segments = tenant.split("/");
	if (segments.length > TENANT_MAX_SEGMENTS) {
		throw new PublicPathError("too_deep");
	}
	for (const segment of segments) {
		if (!TENANT_SEGMENT.test(segment)) {
			throw new PublicPathError(
				segment === "" ? "empty_segment" : "reserved_character"
			);
		}
	}
	return segments;
}

/** Whether `path` would be accepted, without throwing. */
export function isPublicPath(path: string): boolean {
	try {
		publicPathSegments(path);
		return true;
	} catch {
		return false;
	}
}
