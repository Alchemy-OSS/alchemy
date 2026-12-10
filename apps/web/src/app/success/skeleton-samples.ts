import type { GameServerDto } from "@alchemy/shared/api";

// Sample data for the setup progress page's loading skeleton. Skullet lays
// the real page out from it, unseen, to get the skeleton's shape. It is only
// ever passed as a `sample` prop: never shown, never a fallback, never an
// empty state.

const SAMPLE_TIME = "2026-01-01T00:00:00.000Z";

/** A server part of the way through its setup, as this page mostly shows it. */
export const SAMPLE_NEW_SERVER: GameServerDto = {
	agentConnected: false,
	autoHibernate: { enabled: true, idleMinutes: 30 },
	billing: { currentPeriodEnd: null, mode: "usage", subscriptionId: null },
	connectAddress: null,
	createdAt: SAMPLE_TIME,
	gameId: "minecraft-java",
	hostname: null,
	id: "sample-new-server",
	ipv4: null,
	ipv6: null,
	lastSeenAt: null,
	location: "fsn1",
	name: "Sample survival server",
	planId: "ember",
	powerState: null,
	slug: "sample-new",
	status: "provisioning",
	statusMessage: null,
	updatedAt: SAMPLE_TIME,
	variables: {},
};
