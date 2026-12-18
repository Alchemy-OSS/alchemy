import {
	type MutationKey,
	MutationObserver,
	type QueryClient,
} from "@tanstack/react-query";

import { createInFlightLatch } from "@/lib/in-flight";
import {
	createBackupKey,
	type ServerWrite,
	serverWriteKey,
} from "@/lib/panel/server-writes";

/** What the menu can send for a server: one of each at a time. */
export type MenuWrite = ServerWrite | "backup";

/**
 * Writes the command menu has sent and not yet seen settle. Module-wide, so
 * the open menu and its confirm dialog (two hook instances) share it.
 */
const menuWrites = createInFlightLatch();

function writeKey(serverId: string, write: MenuWrite): MutationKey {
	return write === "backup"
		? createBackupKey(serverId)
		: serverWriteKey(serverId, write);
}

/**
 * Sends `request` once per server and write: dropped (returns `undefined`)
 * while the same write is in flight from the menu or from a panel button.
 * It runs as a mutation under the panel's key, so those buttons disable too.
 */
export function sendServerWrite<T>(
	queryClient: QueryClient,
	serverId: string,
	write: MenuWrite,
	request: () => Promise<T>
): Promise<T> | undefined {
	const mutationKey = writeKey(serverId, write);
	if (queryClient.isMutating({ mutationKey }) > 0) {
		return;
	}
	return menuWrites.run(`${serverId}:${write}`, () =>
		new MutationObserver<T, Error, void>(queryClient, {
			mutationFn: request,
			mutationKey,
		}).mutate()
	);
}
