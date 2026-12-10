import type { GameServerDto } from "@alchemy/shared/api";

/**
 * Servers for the dashboard tests (`dashboard-pro.test.ts` for the fleet
 * view, `dashboard-bulk.test.ts` for the bulk power actions).
 */

export function server(partial: Partial<GameServerDto>): GameServerDto {
	return {
		agentConnected: true,
		autoHibernate: { enabled: true, idleMinutes: 15 },
		billing: {
			currentPeriodEnd: null,
			mode: "subscription",
			subscriptionId: null,
		},
		connectAddress: "castle.play.example.com",
		createdAt: "2026-01-01T00:00:00.000Z",
		gameId: "minecraft-java",
		hostname: null,
		id: "s1",
		ipv4: "1.2.3.4",
		ipv6: null,
		lastSeenAt: null,
		location: "fsn1",
		name: "Castle",
		planId: "ember",
		powerState: "running",
		slug: "abc123",
		status: "active",
		statusMessage: null,
		updatedAt: "2026-01-01T00:00:00.000Z",
		variables: {},
		...partial,
	};
}

/** A fleet of seven servers in every state the dashboard knows. */
export const FLEET: GameServerDto[] = [
	server({
		createdAt: "2026-01-05T00:00:00.000Z",
		id: "smp10",
		lastSeenAt: "2026-03-01T10:00:00.000Z",
		name: "smp-10",
	}),
	server({
		createdAt: "2026-01-02T00:00:00.000Z",
		id: "smp2",
		lastSeenAt: "2026-03-03T10:00:00.000Z",
		name: "smp-2",
	}),
	server({
		gameId: "cs2",
		id: "cs",
		location: "hel1",
		name: "Arena",
		powerState: "stopped",
	}),
	server({
		gameId: "tf2",
		id: "tf",
		location: "hel1",
		name: "2fort",
		powerState: null,
		status: "hibernated",
	}),
	server({
		gameId: "tf2",
		id: "tfcrash",
		name: "Badwater",
		powerState: "crashed",
	}),
	server({
		id: "new",
		name: "Fresh",
		powerState: null,
		status: "provisioning",
	}),
	server({
		id: "boot",
		name: "Booting",
		powerState: "starting",
	}),
];

export const ids = (list: readonly { id: string }[]) =>
	list.map((entry) => entry.id);
