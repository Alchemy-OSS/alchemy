"use client";

import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { sendPastedCommands } from "@/lib/panel/paste-commands";
import { useServerSocket } from "@/lib/panel/use-server-socket";

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/** What the command box sends: one command, or all commands of a paste. */
export function useConsoleSend(serverId: string, jumpToLatest: () => void) {
	const { echoCommand, sendCommand } = useServerSocket();

	/** Sends one command; resolves false when it failed (and said so). */
	const send = useCallback(
		async (command: string) => {
			try {
				await sendCommand(command);
				echoCommand(command);
				// Show the answer: resume a paused log and go to the newest line.
				jumpToLatest();
				return true;
			} catch (error) {
				toast.error(`Command failed: ${errorMessage(error)}`);
				return false;
			}
		},
		[echoCommand, jumpToLatest, sendCommand]
	);

	// Not over the live connection: that one never says whether a command was
	// accepted, and a long paste runs into the rate limit.
	const sendPasted = useCallback(
		async (
			commands: readonly string[],
			onProgress: (sent: number) => void
		): Promise<void> => {
			jumpToLatest();
			const { error, sent } = await sendPastedCommands(commands, {
				onProgress,
				send: async (command) => {
					await api.command(serverId, command);
					echoCommand(command);
				},
				sleep: wait,
			});
			if (sent === commands.length) {
				toast.success(`Sent ${sent} commands`);
			} else {
				toast.error(`Stopped after ${sent} of ${commands.length} commands`, {
					description: errorMessage(error),
				});
			}
		},
		[echoCommand, jumpToLatest, serverId]
	);

	return { send, sendPasted };
}
