import { CRASH_CONSOLE_TAIL_LINES } from "@alchemy/shared/crashes";
import type { AgentEvent } from "@alchemy/shared/protocol";

import type { ServerBus } from "../realtime/bus";

type StateEvent = Extract<AgentEvent, { event: "state" }>;

export interface ConsoleArrival {
	/**
	 * Console tail of a crash, as it was when the crash event arrived (the
	 * lines before the crash, never output of a restart after it).
	 */
	crashTail: (serverId: string, event: StateEvent) => string[];
	/** The tunnel hub's `onEventArrival` hook. */
	onEventArrival: (serverId: string, event: AgentEvent) => void;
}

/**
 * Console output goes to the bus the moment it arrives instead of in the
 * per-tunnel event chain, where it waited for the database writes of the
 * events ahead of it (a state change, a health or idle report). Events are
 * still seen in arrival order, so lines never swap places. Because console
 * lines no longer wait for a crash event to be handled, the crash's tail is
 * taken at arrival too, so the stored incident shows the same lines as
 * before.
 */
export function createConsoleArrival(
	bus: Pick<ServerBus, "appendConsole" | "consoleTail">
): ConsoleArrival {
	const crashTails = new WeakMap<StateEvent, string[]>();
	return {
		crashTail: (serverId, event) =>
			crashTails.get(event) ??
			bus.consoleTail(serverId, CRASH_CONSOLE_TAIL_LINES),
		onEventArrival: (serverId, event) => {
			if (event.event === "console") {
				bus.appendConsole(serverId, event.lines);
			} else if (event.event === "state" && event.state === "crashed") {
				crashTails.set(
					event,
					bus.consoleTail(serverId, CRASH_CONSOLE_TAIL_LINES)
				);
			}
		},
	};
}
