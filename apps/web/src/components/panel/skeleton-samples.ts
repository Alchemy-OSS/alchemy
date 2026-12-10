import type { GameServerDto } from "@alchemy/shared/api";

import { buildPanelValue, type PanelValue } from "./panel-context";

// Sample data for the panel shell's loading skeletons. Skullet lays the real
// header out from it, unseen, to get the skeleton's shape. It is only ever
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
	location: "fsn1",
	planId: "ember",
	statusMessage: null,
	updatedAt: SAMPLE_TIME,
	variables: {},
} satisfies Partial<GameServerDto>;

const SAMPLE_PANEL_SERVER: GameServerDto = {
	...SAMPLE_SERVER_BASE,
	connectAddress: "sample.play.example.com:25565",
	gameId: "minecraft-java",
	id: "sample-server",
	name: "Sample survival server",
	powerState: "running",
	slug: "sample",
	status: "active",
};

/** The panel of one server, for the skeleton of the panel shell. */
export const SAMPLE_PANEL: PanelValue = buildPanelValue(SAMPLE_PANEL_SERVER);

/** Servers in the header's server switcher. */
export const SAMPLE_SWITCHER_SERVERS: GameServerDto[] = [
	{
		...SAMPLE_SERVER_BASE,
		connectAddress: "sample-one.play.example.com:25565",
		gameId: "minecraft-java",
		id: "sample-server-1",
		name: "Sample survival server",
		powerState: "running",
		slug: "sample-one",
		status: "active",
	},
	{
		...SAMPLE_SERVER_BASE,
		connectAddress: "sample-two.play.example.com:2456",
		gameId: "valheim",
		id: "sample-server-2",
		name: "Sample weekend world",
		powerState: "stopped",
		slug: "sample-two",
		status: "active",
	},
	{
		...SAMPLE_SERVER_BASE,
		connectAddress: null,
		gameId: "rust",
		id: "sample-server-3",
		name: "Sample server three",
		powerState: null,
		slug: "sample-three",
		status: "hibernated",
	},
];
