import type { GameServerDto } from "@alchemy/shared/api";
import { machineCpu } from "@alchemy/shared/cpu-label";
import { paidHetznerServerType } from "@alchemy/shared/paid-hosts";

import type { GameServerFields } from "./models/game-server.model";

type MachineFields = Pick<GameServerFields, "planId"> &
	Partial<
		Pick<
			GameServerFields,
			| "capacityTier"
			| "complimentary"
			| "host"
			| "serverTypeOverride"
			| "valueCapacity"
		>
	>;

/**
 * The CPU of a paid host (issue #115). Every CX type and every OVH VPS
 * shares its CPU time.
 */
function hostCpu(server: MachineFields): GameServerDto["cpu"] {
	if (!server.host) {
		return undefined;
	}
	const type =
		server.host.provider === "hetzner-cloud"
			? paidHetznerServerType(server.planId)
			: null;
	return type ? machineCpu(type) : { shared: true };
}

/**
 * The CPU of the machine the server's record names; undefined when the
 * record names none, which means the plan's own type in its location.
 */
export function serverCpu(server: MachineFields): GameServerDto["cpu"] {
	const { complimentary, serverTypeOverride, valueCapacity } = server;
	if (complimentary) {
		return machineCpu(complimentary.size, complimentary.vcpu);
	}
	if (valueCapacity) {
		return machineCpu(valueCapacity.size);
	}
	const host = hostCpu(server);
	if (host) {
		return host;
	}
	return serverTypeOverride ? machineCpu(serverTypeOverride) : undefined;
}

/** `GameServerDto.capacityTier` (issue #99) and `cpu` (issue #113), each only when known. */
export function machineDtoFields(
	server: MachineFields
): Pick<GameServerDto, "capacityTier" | "cpu"> {
	const cpu = serverCpu(server);
	return {
		...(server.capacityTier === "value"
			? { capacityTier: "value" as const }
			: {}),
		...(cpu ? { cpu } : {}),
	};
}
