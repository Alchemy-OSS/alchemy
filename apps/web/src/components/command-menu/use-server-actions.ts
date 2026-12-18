"use client";

import type { GameServerDto, PowerAction } from "@alchemy/shared/api";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { READY_IN } from "@/lib/copy";
import { errorMessage } from "@/lib/errors";
import { ADDRESS_COPIED_EVENT } from "@/lib/panel/getting-started";
import { POWER_PROGRESS_LABELS } from "@/lib/panel/live-state";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";

import type { ServerAction } from "./commands";
import { sendServerWrite } from "./menu-writes";

const POWER_LABELS: Record<PowerAction, string> = {
	kill: "Force kill",
	restart: "Restart",
	start: "Start",
	stop: "Stop",
};

/** The console's command box (aria-label set in console-tab.tsx). */
export const CONSOLE_INPUT_SELECTOR = 'input[aria-label="Console command"]';
const FOCUS_POLL_MS = 100;
const FOCUS_WAIT_MS = 8000;

/** Same default name the Backups tab suggests. */
export function defaultBackupName(now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/**
 * Focus the console's command box once the Console tab has rendered it and
 * it is enabled. Gives up after a few seconds, or as soon as the user puts
 * focus somewhere else.
 */
export function focusConsoleInputWhenReady() {
	const startedOn = document.activeElement;
	const deadline = Date.now() + FOCUS_WAIT_MS;
	const tick = () => {
		const active = document.activeElement;
		if (active && active !== document.body && active !== startedOn) {
			return;
		}
		const input = document.querySelector<HTMLInputElement>(
			CONSOLE_INPUT_SELECTOR
		);
		if (input && !input.disabled) {
			input.focus();
			return;
		}
		if (Date.now() < deadline) {
			window.setTimeout(tick, FOCUS_POLL_MS);
		}
	};
	tick();
}

/** Copy the address players type. Must run inside the click or key handler (clipboard needs it). */
export function copyConnectAddress(server: GameServerDto) {
	const address = server.connectAddress;
	if (!address) {
		return;
	}
	navigator.clipboard.writeText(address).then(
		() => {
			window.dispatchEvent(new Event(ADDRESS_COPIED_EVENT));
			toast.success(`Address of ${server.name} copied`);
		},
		() => toast.error("Could not access the clipboard")
	);
}

/**
 * Runs server actions picked in the command menu through the API client,
 * with the same toasts as the dashboard's power buttons. Navigation and
 * copy are handled by the menu itself.
 */
export function useServerActions() {
	const queryClient = useQueryClient();

	const refresh = useCallback(
		(id: string, next?: GameServerDto) => {
			if (next) {
				queryClient.setQueryData(queryKeys.server(id), next);
			} else {
				queryClient.invalidateQueries({
					exact: true,
					queryKey: queryKeys.server(id),
				});
			}
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
		},
		[queryClient]
	);

	// Every write goes through sendServerWrite: a second one for the same
	// server and kind is dropped while the first is in flight.
	const power = useCallback(
		(server: GameServerDto, action: PowerAction) => {
			const sent = sendServerWrite(queryClient, server.id, "power", () =>
				api.power(server.id, action)
			);
			if (!sent) {
				return;
			}
			const id = toast.loading(POWER_PROGRESS_LABELS[action]);
			sent.then(
				() => {
					toast.success(`${POWER_LABELS[action]} sent to ${server.name}`, {
						id,
					});
					refresh(server.id);
				},
				(error: unknown) =>
					toast.error(
						`${POWER_LABELS[action]} failed: ${errorMessage(error)}`,
						{
							id,
						}
					)
			);
		},
		[queryClient, refresh]
	);

	return useCallback(
		(server: GameServerDto, action: ServerAction) => {
			switch (action) {
				case "start":
				case "stop":
				case "restart":
				case "kill":
					power(server, action);
					return;
				case "wake":
					sendServerWrite(queryClient, server.id, "wake", () =>
						api.wake(server.id)
					)?.then(
						(next) => {
							refresh(server.id, next);
							toast.success(`Waking ${server.name}. Ready in ${READY_IN}.`);
						},
						(error: unknown) =>
							toast.error(`Wake failed: ${errorMessage(error)}`)
					);
					return;
				case "sleep":
					sendServerWrite(queryClient, server.id, "hibernate", () =>
						api.hibernate(server.id)
					)?.then(
						(next) => {
							refresh(server.id, next);
							toast.success(
								`${server.name} is going to sleep. The world is saved first.`
							);
						},
						(error: unknown) =>
							toast.error(`Sleep failed: ${errorMessage(error)}`)
					);
					return;
				case "backup": {
					const name = defaultBackupName();
					sendServerWrite(queryClient, server.id, "backup", () =>
						api.backups.create(server.id, { name })
					)?.then(
						() => {
							queryClient.invalidateQueries({
								queryKey: panelKeys.backups(server.id),
							});
							toast.success(`Backup "${name}" started`);
						},
						(error: unknown) =>
							toast.error(`Backup failed: ${errorMessage(error)}`)
					);
					return;
				}
				case "copy-address":
					copyConnectAddress(server);
					return;
				default:
					// "console" is a navigation, handled by the menu.
					return;
			}
		},
		[power, queryClient, refresh]
	);
}
