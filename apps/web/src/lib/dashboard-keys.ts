/** Dashboard keyboard shortcuts: what a key press means and the overview. */

export type FleetCommand =
	| { type: "move"; delta: 1 | -1; extend: boolean }
	| { type: "open" }
	| { type: "console" }
	| { type: "power"; action: "start" | "restart" | "stop" }
	| { type: "select" }
	| { type: "selectAll" }
	| { type: "escape" }
	| { type: "search" }
	| { type: "pin" }
	| { type: "copyAddress" };

const LETTER_COMMANDS: Record<string, FleetCommand> = {
	a: { type: "copyAddress" },
	c: { type: "console" },
	o: { type: "open" },
	p: { type: "pin" },
	r: { action: "restart", type: "power" },
	s: { action: "start", type: "power" },
	t: { action: "stop", type: "power" },
	x: { type: "select" },
};

/**
 * What a key press means on the dashboard, or null when it is not ours.
 * The caller has already ruled out presses made while typing in a field.
 */
export function fleetKeyCommand(event: {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	shiftKey: boolean;
}): FleetCommand | null {
	const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
	if (event.altKey) {
		return null;
	}
	if (event.ctrlKey || event.metaKey) {
		return key === "a" && !event.shiftKey ? { type: "selectAll" } : null;
	}
	if (key === "j" || key === "ArrowDown") {
		return { delta: 1, extend: event.shiftKey, type: "move" };
	}
	if (key === "k" || key === "ArrowUp") {
		return { delta: -1, extend: event.shiftKey, type: "move" };
	}
	if (key === "/") {
		return { type: "search" };
	}
	if (event.shiftKey) {
		return null;
	}
	if (key === "Enter") {
		return { type: "open" };
	}
	if (key === "Escape") {
		return { type: "escape" };
	}
	return LETTER_COMMANDS[key] ?? null;
}

/** The shortcut list for the "?" overview. */
export const FLEET_SHORTCUTS: readonly {
	keys: readonly string[];
	label: string;
}[] = [
	{ keys: ["/"], label: "Search servers" },
	{ keys: ["J"], label: "Next server (or the down arrow)" },
	{ keys: ["K"], label: "Previous server (or the up arrow)" },
	{ keys: ["Enter"], label: "Open the server" },
	{ keys: ["C"], label: "Open its console" },
	{ keys: ["A"], label: "Copy its address" },
	{ keys: ["S"], label: "Start or wake it" },
	{ keys: ["R"], label: "Restart it" },
	{ keys: ["T"], label: "Stop it" },
	{ keys: ["P"], label: "Pin or unpin it" },
	{ keys: ["X"], label: "Select it" },
	{ keys: ["Shift", "J"], label: "Select while moving down" },
	{ keys: ["Shift", "K"], label: "Select while moving up" },
	{ keys: ["Ctrl", "A"], label: "Select every server shown" },
	{ keys: ["Esc"], label: "Clear the selection" },
];
