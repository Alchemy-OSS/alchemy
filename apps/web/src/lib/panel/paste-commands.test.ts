import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "@/lib/api-request";
import { sendPastedCommands } from "./paste-commands";

const COMMANDS = Array.from({ length: 45 }, (_, index) => `say ${index}`);

const tooMany = () =>
	new ApiRequestError(429, "rate_limited", "Too many requests", {
		retryAfterSeconds: 2,
	});

/** A game behind a limit of `burst` commands, filled again by each wait. */
function limitedGame(burst: number, failAt?: string) {
	const received: string[] = [];
	const waits: number[] = [];
	const progress: number[] = [];
	let left = burst;
	return {
		options: {
			onProgress: (sent: number) => {
				progress.push(sent);
			},
			send: (command: string) => {
				if (command === failAt) {
					return Promise.reject(
						new ApiRequestError(409, "not_running", "The game is not running")
					);
				}
				if (left === 0) {
					return Promise.reject(tooMany());
				}
				left -= 1;
				received.push(command);
				return Promise.resolve();
			},
			sleep: (ms: number) => {
				waits.push(ms);
				left = burst;
				return Promise.resolve();
			},
		},
		progress,
		received,
		waits,
	};
}

describe("sendPastedCommands", () => {
	test("every command arrives once and in order, past the rate limit", async () => {
		const game = limitedGame(20);
		expect(await sendPastedCommands(COMMANDS, game.options)).toEqual({
			error: null,
			sent: 45,
		});
		expect(game.received).toEqual(COMMANDS);
		expect(game.waits).toEqual([2000, 2000]);
		expect(game.progress).toEqual(COMMANDS.map((_, index) => index));
	});

	test("stops at any other error and says how many were sent", async () => {
		const game = limitedGame(20, "say 30");
		const result = await sendPastedCommands(COMMANDS, game.options);
		expect(result.sent).toBe(30);
		expect(result.error).toMatchObject({ code: "not_running" });
		expect(game.received).toEqual(COMMANDS.slice(0, 30));
	});

	test("gives up when the limit never ends", async () => {
		const waits: number[] = [];
		const result = await sendPastedCommands(["list"], {
			onProgress: () => undefined,
			send: () => Promise.reject(tooMany()),
			sleep: (ms) => {
				waits.push(ms);
				return Promise.resolve();
			},
		});
		expect(result).toMatchObject({ error: { status: 429 }, sent: 0 });
		expect(waits).toHaveLength(10);
	});
});
