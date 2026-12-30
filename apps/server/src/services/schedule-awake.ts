import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";

export interface TriggerServerState {
	desiredState: string;
	status: string;
}

export async function loadServerState(
	serverId: string
): Promise<TriggerServerState | null> {
	const server = await GameServer.findById(serverId)
		.select({ desiredState: 1, status: 1 })
		.lean()
		.exec();
	return server
		? {
				desiredState: String(server.desiredState),
				status: String(server.status),
			}
		: null;
}

/**
 * Whether events of a server may start schedules: only while it is awake
 * and meant to run. An event or "after" schedule never wakes a server by
 * itself, because a wake costs the customer money; only a `wake` step of a
 * cron or once schedule wakes a sleeping server. While a server goes to
 * sleep its game stops, and that stop must not start anything either.
 */
export function eventsMayFire(server: TriggerServerState | null): boolean {
	return (
		server !== null &&
		server.status === "active" &&
		server.desiredState === "running"
	);
}

/**
 * Whether a schedule of the server is running now, or waits to go on after a
 * restart of the control plane. An idle server stays awake until it ended.
 */
export async function scheduleIsRunning(
	serverId: string,
	now = new Date()
): Promise<boolean> {
	const running = await Schedule.exists({
		$or: [{ lockedUntil: { $gt: now } }, { parked: { $ne: null } }],
		serverId: toObjectId(serverId),
	}).exec();
	return running !== null;
}
