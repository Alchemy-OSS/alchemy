import { HOST_KEY_MISMATCH_CODE } from "@alchemy/shared/fleet";

import { stripAnsi } from "../job-log";

/**
 * What a failed `alchemy deploy` run said: SSH not up yet (retry the run,
 * v5 H13) or a pinned host key that no longer matches (never retry, v7 L5).
 * Used by the Alchemy driver and its worker.
 */

const SSH_NOT_READY =
	/ssh exited (?:with code )?255|Connection refused|banner/i;
/** v7 L5b: the patched Alchemy SSH refused the VM's host key. */
const HOST_KEY_MISMATCH = new RegExp(
	`${HOST_KEY_MISMATCH_CODE}|Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED`,
	"i"
);

/** v7 L5: whether a failed deploy's output reports a pinned host key mismatch. */
export function isHostKeyMismatch(output: string): boolean {
	return HOST_KEY_MISMATCH.test(stripAnsi(output));
}

/**
 * v5 H13: whether a failed deploy's output says SSH was not up yet. Never
 * for a host key mismatch (v7 L5): ssh also exits 255 there, but retrying
 * a possibly hijacked host is exactly what pinning must prevent.
 */
export function isSshNotReady(output: string): boolean {
	return !isHostKeyMismatch(output) && SSH_NOT_READY.test(stripAnsi(output));
}

/**
 * v7 L5: the job error for a host key mismatch, `host_key_mismatch: <ssh
 * line>` (the worker fails it without retry and alerts operators).
 */
export function hostKeyMismatchMessage(output: string): string {
	const line =
		stripAnsi(output)
			.split("\n")
			.map((entry) => entry.trim())
			.find((entry) => HOST_KEY_MISMATCH.test(entry)) ??
		"Host key verification failed";
	const detail = line.startsWith(`${HOST_KEY_MISMATCH_CODE}:`)
		? line.slice(HOST_KEY_MISMATCH_CODE.length + 1).trim()
		: line;
	return `${HOST_KEY_MISMATCH_CODE}: ${detail}`;
}

/** A failed CLI run, with its output (for the SSH retry). */
export class CliFailure extends Error {
	readonly output: string;

	constructor(message: string, output: string) {
		super(message);
		this.name = "CliFailure";
		this.output = output;
	}
}
