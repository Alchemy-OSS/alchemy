import type { GameServerDto } from "@alchemy/shared/api";

/** A running, connected server owned by the caller; tests override what they need. */
export function gameServer(
	partial: Partial<GameServerDto> = {}
): GameServerDto {
	return {
		agentConnected: true,
		autoHibernate: { enabled: true, idleMinutes: 15 },
		billing: { currentPeriodEnd: null, mode: "free", subscriptionId: null },
		connectAddress: "1.2.3.4:27015",
		createdAt: "2026-01-01T00:00:00.000Z",
		gameId: "tf2",
		hostname: null,
		id: "s1",
		ipv4: "1.2.3.4",
		ipv6: null,
		lastSeenAt: null,
		location: "fsn1",
		name: "Test",
		planId: "blaze",
		powerState: "running",
		slug: "abc123",
		status: "active",
		statusMessage: null,
		updatedAt: "2026-01-01T00:00:00.000Z",
		variables: {},
		...partial,
	};
}
