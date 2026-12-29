import type { GameServerDto } from "@alchemy/shared/api";
import { toast } from "sonner";

import { availableActions } from "@/components/server-power-actions";
import { FLEET_ACTION_LABELS, resolveRowAction } from "@/lib/dashboard-bulk";
import { fleetKeyCommand } from "@/lib/dashboard-keys";
import { isTypingTarget } from "@/lib/panel/sections";

import type { FleetPower } from "./fleet-bulk";

/** Focus on one of these keeps Enter for itself. */
const PRESSABLE = "a, button, summary, [role='checkbox'], [role='button']";

export async function copyAddress(server: GameServerDto) {
	if (!server.connectAddress) {
		toast.message(`${server.name} has no address yet`);
		return;
	}
	try {
		await navigator.clipboard.writeText(server.connectAddress);
		toast.success(`Copied ${server.connectAddress}`);
	} catch {
		toast.error("Could not access the clipboard");
	}
}

/** S, R or T: on the ticked servers when there are any, else on the cursor row. */
export function powerFromKeyboard(
	wanted: "start" | "restart" | "stop",
	selectedServers: readonly GameServerDto[],
	cursorServer: GameServerDto | null,
	power: FleetPower
) {
	const word = FLEET_ACTION_LABELS[wanted].toLowerCase();
	if (selectedServers.length > 0) {
		const sent =
			power.request(wanted, selectedServers) ||
			(wanted === "start" && power.request("wake", selectedServers));
		if (!sent) {
			toast.message(`None of the selected servers can ${word} right now`);
		}
		return;
	}
	if (!cursorServer) {
		return;
	}
	const action = resolveRowAction(wanted, availableActions(cursorServer));
	if (!(action && power.request(action, [cursorServer]))) {
		toast.message(`${cursorServer.name} cannot ${word} right now`);
	}
}

/**
 * The list command a key press asks for, or null when the list should leave
 * it alone: typing, an IME, a held action key, or Enter on a control.
 */
export function listCommand(
	event: KeyboardEvent,
	search: HTMLInputElement | null
): ReturnType<typeof fleetKeyCommand> {
	if (event.defaultPrevented || event.isComposing) {
		return null;
	}
	const target = event.target as HTMLElement | null;
	if (isTypingTarget(target)) {
		// Esc in the search box hands the keyboard back to the list.
		if (event.key === "Escape" && target === search) {
			search?.blur();
		}
		return null;
	}
	const command = fleetKeyCommand(event);
	// A held key only moves the cursor; it never repeats an action.
	if (!command || (event.repeat && command.type !== "move")) {
		return null;
	}
	if (event.key === "Enter" && target?.closest?.(PRESSABLE)) {
		return null;
	}
	return command;
}
