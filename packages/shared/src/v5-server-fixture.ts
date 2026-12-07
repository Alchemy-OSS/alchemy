import { type GameServerDto, GameServerDtoSchema } from "./api";

/** A valid v5 server DTO for contract tests; `overrides` replace fields. */
export function serverDto(
	overrides: Partial<GameServerDto> = {}
): GameServerDto {
	return GameServerDtoSchema.parse({
		agentConnected: false,
		autoHibernate: { enabled: true, idleMinutes: 15 },
		billing: {
			currentPeriodEnd: null,
			mode: "subscription",
			subscriptionId: null,
		},
		connectAddress: null,
		createdAt: "2026-10-24T00:00:00.000Z",
		gameId: "minecraft-java",
		hostname: null,
		id: "srv_1",
		ipv4: null,
		ipv6: null,
		lastSeenAt: null,
		location: "nbg1",
		name: "SMP",
		planId: "spark",
		powerState: null,
		slug: "mc-abc123",
		status: "active",
		statusMessage: null,
		updatedAt: "2026-10-24T00:00:00.000Z",
		variables: {},
		...overrides,
	});
}
