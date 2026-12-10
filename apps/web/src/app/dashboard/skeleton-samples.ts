import type { GameServerDto } from "@alchemy/shared/api";

// Sample data for the dashboard's loading skeletons. Skullet lays the real
// list out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

const SAMPLE_TIME = "2026-01-01T00:00:00.000Z";

const SAMPLE_SERVER_BASE = {
	agentConnected: true,
	autoHibernate: { enabled: true, idleMinutes: 30 },
	billing: { currentPeriodEnd: null, mode: "usage", subscriptionId: null },
	createdAt: SAMPLE_TIME,
	hostname: null,
	ipv4: null,
	ipv6: null,
	lastSeenAt: SAMPLE_TIME,
	statusMessage: null,
	updatedAt: SAMPLE_TIME,
	variables: {},
} satisfies Partial<GameServerDto>;

export const SAMPLE_SERVERS: GameServerDto[] = [
	{
		...SAMPLE_SERVER_BASE,
		connectAddress: "sample-one.play.example.com:25565",
		gameId: "minecraft-java",
		id: "sample-server-1",
		location: "fsn1",
		name: "Sample survival server",
		planId: "ember",
		powerState: "running",
		slug: "sample-one",
		status: "active",
	},
	{
		...SAMPLE_SERVER_BASE,
		connectAddress: "sample-two.play.example.com:2456",
		gameId: "valheim",
		id: "sample-server-2",
		location: "hel1",
		name: "Sample weekend world",
		planId: "blaze",
		powerState: "stopped",
		slug: "sample-two",
		status: "active",
	},
	{
		...SAMPLE_SERVER_BASE,
		agentConnected: false,
		connectAddress: "sample-three.play.example.com:28015",
		gameId: "rust",
		id: "sample-server-3",
		location: "ash",
		name: "Sample server three",
		planId: "inferno",
		powerState: null,
		slug: "sample-three",
		status: "hibernated",
	},
];
