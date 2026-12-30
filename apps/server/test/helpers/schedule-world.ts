import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { Permission } from "@alchemy/shared/permissions";

import { JobQueue } from "../../src/provisioner/queue";
import { ServerBus } from "../../src/realtime/bus";
import type { StepDeps } from "../../src/scheduler/steps";
import { ServerStore } from "../../src/services/server-store";

export interface ScheduleWorld {
	/** Every console command the fake agent got. */
	calls: string[];
	deps: StepDeps;
}

/** Step deps with a fake agent; `onCommand` runs during a command step. */
export function scheduleWorld(
	onCommand: (command: string) => unknown = () => undefined
): ScheduleWorld {
	const calls: string[] = [];
	const bus = new ServerBus();
	const hub: StepDeps["hub"] = {
		call: (async (_serverId: string, method: string, params: unknown) => {
			if (method === "console.command") {
				const { command } = params as { command: string };
				calls.push(command);
				await onCommand(command);
			}
			return { ok: true };
		}) as unknown as StepDeps["hub"]["call"],
		hasFeature: () => true,
		isConnected: () => true,
		waitForConnection: () => Promise.resolve(true),
	};
	return {
		calls,
		deps: {
			billing: { canRun: () => true },
			bus,
			hub,
			queue: new JobQueue(),
			store: new ServerStore(bus, { dnsZone: null }),
		},
	};
}

/** A schedule that is due now (switch it off or set `nextRunAt` to change). */
export function addSchedule(
	serverId: string,
	userId: string,
	fields: Record<string, unknown> = {}
) {
	return Schedule.create({
		cron: "0 4 * * *",
		enabled: true,
		name: "Nightly",
		nextRunAt: new Date(Date.now() - 1000),
		serverId,
		steps: [{ command: "say hi", type: "command" }],
		timezone: "UTC",
		userId,
		...fields,
	});
}

export function addMember(
	serverId: string,
	ownerId: string,
	userId: string,
	permissions: Permission[]
) {
	return ServerMember.create({
		invitedBy: ownerId,
		permissions,
		serverId,
		userId,
	});
}
