import { AsyncLocalStorage } from "node:async_hooks";
import { hostname } from "node:os";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
	debug: 10,
	error: 40,
	info: 20,
	warn: 30,
};

const secrets = new Set<string>();
let threshold: LogLevel = "info";

/** Configure the global log threshold. */
export function setLogLevel(level: LogLevel): void {
	threshold = level;
}

/** Register a value (e.g. the agent token) that must never appear in log output. */
export function registerSecret(secret: string): void {
	if (secret.length >= 4) {
		secrets.add(secret);
	}
}

/** Per-operation ids shown on every line logged inside `runWithOperation`. */
export interface OperationContext {
	/** RPC frame id from the control plane. */
	op?: string;
	/** API request id (`x-request-id`) that caused the operation. */
	requestId?: string;
}

const operation = new AsyncLocalStorage<OperationContext>();
const identity: { nodeId?: string; serverId?: string } = {};

/** Set the node and server ids that prefix every log line. */
export function setLogIdentity(next: {
	nodeId?: string;
	serverId?: string;
}): void {
	identity.nodeId = next.nodeId;
	identity.serverId = next.serverId;
}

/** Run `fn` so every log line inside it carries the operation ids. */
export function runWithOperation<T>(context: OperationContext, fn: () => T): T {
	return operation.run(context, fn);
}

/** The `node= server= op= req=` tag for a log line (empty if nothing set). */
export function traceTag(): string {
	const ctx = operation.getStore();
	const parts: string[] = [];
	if (identity.nodeId) {
		parts.push(`node=${identity.nodeId}`);
	}
	if (identity.serverId) {
		parts.push(`server=${identity.serverId}`);
	}
	if (ctx?.op) {
		parts.push(`op=${ctx.op}`);
	}
	if (ctx?.requestId) {
		parts.push(`req=${ctx.requestId}`);
	}
	return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function redact(text: string): string {
	let out = text;
	for (const secret of secrets) {
		out = out.split(secret).join("[REDACTED]");
	}
	return out;
}

function formatExtra(extra: unknown): string {
	if (extra === undefined) {
		return "";
	}
	if (extra instanceof Error) {
		return ` ${extra.name}: ${extra.message}`;
	}
	try {
		return ` ${JSON.stringify(extra, (_key, value: unknown) =>
			value instanceof Error ? `${value.name}: ${value.message}` : value
		)}`;
	} catch {
		return " [unserializable]";
	}
}

export interface Logger {
	child: (scope: string) => Logger;
	debug: (message: string, extra?: unknown) => void;
	error: (message: string, extra?: unknown) => void;
	info: (message: string, extra?: unknown) => void;
	warn: (message: string, extra?: unknown) => void;
}

function write(
	level: LogLevel,
	scope: string,
	message: string,
	extra: unknown
): void {
	if (LEVEL_ORDER[level] < LEVEL_ORDER[threshold]) {
		return;
	}
	const line = redact(
		`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}]${traceTag()} ${message}${formatExtra(extra)}`
	);
	if (level === "error" || level === "warn") {
		process.stderr.write(`${line}\n`);
	} else {
		process.stdout.write(`${line}\n`);
	}
}

/** Create a scoped logger. */
export function createLogger(scope: string): Logger {
	return {
		child: (sub) => createLogger(`${scope}:${sub}`),
		debug: (message, extra) => write("debug", scope, message, extra),
		error: (message, extra) => write("error", scope, message, extra),
		info: (message, extra) => write("info", scope, message, extra),
		warn: (message, extra) => write("warn", scope, message, extra),
	};
}

/**
 * Set the log threshold and the ids every line carries: the node id
 * (`AGENT_NODE_ID`, else the host name; a node agent passes its own id) and
 * the server id.
 */
export function configureLog(
	level: LogLevel,
	serverId: string,
	nodeId = process.env.AGENT_NODE_ID || hostname()
): void {
	setLogLevel(level);
	setLogIdentity({ nodeId, serverId });
}
