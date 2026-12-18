import type { PowerState } from "@alchemy/shared/protocol";

/** The connection label of the console: whether it is live, and what the game is doing. */

export type ConsoleConnectionTone = "busy" | "live" | "off";

export interface ConsoleConnection {
	/** For screen readers, said when it changes. */
	announcement: string;
	/** The panel lost its live connection and a retry makes sense. */
	canRetry: boolean;
	/** The server is stopped or crashed and can be started from here. */
	canStart: boolean;
	label: string;
	tone: ConsoleConnectionTone;
}

/**
 * One label for the state of the console: first whether the panel is
 * connected at all, then what the game is doing.
 */
export function consoleConnection(input: {
	/** The panel refreshes over plain requests instead of the live connection (#65). */
	polling?: boolean;
	powerState: PowerState | null;
	reconnectAttempt: number;
	status: "closed" | "connecting" | "open";
}): ConsoleConnection {
	const { polling = false, powerState, reconnectAttempt, status } = input;
	if (status !== "open" && polling && powerState === "running") {
		return {
			announcement:
				"The server is running. The console refreshes every few seconds.",
			canRetry: true,
			canStart: false,
			label: "Running",
			tone: "live",
		};
	}
	if (status !== "open" && !polling) {
		if (reconnectAttempt === 0 && status === "connecting") {
			return {
				announcement: "Connecting to the console",
				canRetry: false,
				canStart: false,
				label: "Connecting",
				tone: "busy",
			};
		}
		return {
			announcement: "Connection lost. Reconnecting.",
			canRetry: true,
			canStart: false,
			label:
				reconnectAttempt > 1
					? `Reconnecting, attempt ${reconnectAttempt}`
					: "Reconnecting",
			tone: "busy",
		};
	}
	switch (powerState) {
		case "running":
			return {
				announcement: "Console connected, streaming live",
				canRetry: false,
				canStart: false,
				label: "Live",
				tone: "live",
			};
		case "starting":
			return {
				announcement: "The server is starting",
				canRetry: false,
				canStart: false,
				label: "Starting",
				tone: "busy",
			};
		case "stopping":
			return {
				announcement: "The server is stopping",
				canRetry: false,
				canStart: false,
				label: "Stopping",
				tone: "busy",
			};
		case "installing":
			return {
				announcement: "The server is installing",
				canRetry: false,
				canStart: false,
				label: "Installing",
				tone: "busy",
			};
		case "crashed":
			return {
				announcement: "The server crashed",
				canRetry: false,
				canStart: true,
				label: "Crashed",
				tone: "off",
			};
		default:
			return {
				announcement: "The server is stopped",
				canRetry: false,
				canStart: true,
				label: "Stopped",
				tone: "off",
			};
	}
}
