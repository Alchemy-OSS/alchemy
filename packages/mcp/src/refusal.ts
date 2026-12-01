import type { z } from "zod";
import { cleanLine, LIMITS } from "./safety";

/**
 * A call this server refuses by itself. The message is safe to show; `code`
 * is stable, so an agent can tell refusals apart without reading the text.
 */
export class RefusedError extends Error {
	override name = "RefusedError";
	readonly code: string;
	/** What to do instead, when there is something. */
	readonly next: string | undefined;

	constructor(message: string, code = "refused", next?: string) {
		super(message);
		this.code = code;
		this.next = next;
	}
}

/** Which arguments were wrong, without repeating their values. */
export function describeIssues(error: z.ZodError): string {
	const parts = error.issues.slice(0, 5).map((issue) => {
		const where = issue.path.map(String).join(".");
		return where ? `${where}: ${issue.message}` : issue.message;
	});
	return `The arguments were not accepted. ${cleanLine(parts.join("; "), LIMITS.errorChars)}`;
}
