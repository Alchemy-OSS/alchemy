import { log } from "evlog";

import { traceFields } from "./request-context";

type Fields = Record<string, unknown>;

/** Structured background logger (outside of request scope) built on evlog wide events. */
export interface Logger {
	debug: (message: string, fields?: Fields) => void;
	error: (message: string, fields?: Fields) => void;
	info: (message: string, fields?: Fields) => void;
	warn: (message: string, fields?: Fields) => void;
}

export function createLogger(scope: string): Logger {
	// Inside a request the line carries its request id (and user id).
	const event = (message: string, fields?: Fields) => ({
		message,
		scope,
		...traceFields(),
		...fields,
	});
	return {
		debug: (message, fields) => log.debug(event(message, fields)),
		error: (message, fields) => log.error(event(message, fields)),
		info: (message, fields) => log.info(event(message, fields)),
		warn: (message, fields) => log.warn(event(message, fields)),
	};
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
