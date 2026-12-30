import { rateLimitWait } from "./rate-limit";

/** Waits in a row for one command before the paste gives up. */
const MAX_WAITS = 10;

interface PasteOptions {
	/** Called before each command with how many were sent so far. */
	onProgress: (sent: number) => void;
	/** Sends one command; rejects when the API refused it. */
	send: (command: string) => Promise<unknown>;
	sleep: (ms: number) => Promise<void>;
}

export interface PasteResult {
	/** Why it stopped; null when every command was sent. */
	error: unknown;
	sent: number;
}

/** Send one command; on "too many requests", wait and send the same one again. */
async function sendOne(
	command: string,
	{ send, sleep }: PasteOptions
): Promise<void> {
	for (let waits = 0; ; waits += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after another on purpose.
			await send(command);
			return;
		} catch (error) {
			const seconds = rateLimitWait(error);
			if (seconds === null || waits >= MAX_WAITS) {
				throw error;
			}
			await sleep(seconds * 1000);
		}
	}
}

/**
 * Sends pasted commands in order, each after the one before was accepted.
 * Stops at the first command that fails for another reason than the rate
 * limit, so later ones never run without it.
 */
export async function sendPastedCommands(
	commands: readonly string[],
	options: PasteOptions
): Promise<PasteResult> {
	let sent = 0;
	for (const command of commands) {
		options.onProgress(sent);
		try {
			// biome-ignore lint/performance/noAwaitInLoops: the order of the commands matters.
			await sendOne(command, options);
		} catch (error) {
			return { error, sent };
		}
		sent += 1;
	}
	return { error: null, sent };
}
