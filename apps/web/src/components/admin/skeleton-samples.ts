import type { FleetAgentDto, FleetResponse } from "@alchemy/shared/fleet";
import type { PriceWatchAdmin } from "@alchemy/shared/price-watch/dto";
import type { PriorityAccountDto } from "@alchemy/shared/priority-support";
import type { StaffMemberDto } from "@alchemy/shared/staff-sign-in";
import type { UnpaidAccountDto } from "@alchemy/shared/unpaid-accounts";

// Sample data for the operator pages' loading skeletons. Skullet lays the
// real content out from it, unseen, to get the skeleton's shape. Each is
// only ever passed as a `sample` prop: never shown, never a fallback, never
// an empty state.

const SAMPLE_TIME = "2026-01-01T00:00:00.000Z";
const SAMPLE_BUILD = "sample-build-1";

const SAMPLE_AGENT_BASE = {
	agent: {
		buildId: SAMPLE_BUILD,
		connectedAt: SAMPLE_TIME,
		egress: "active",
		egressCheckedAt: SAMPLE_TIME,
		features: [],
		hostname: "sample-host",
		protocolVersion: 1,
		version: "1.0.0",
	},
	agentConnected: true,
	gameId: "minecraft-java",
	lastSeenAt: SAMPLE_TIME,
	location: "fsn1",
	outdated: false,
	ownerEmail: "owner@example.com",
	planId: "spark",
	status: "running",
} satisfies Partial<FleetAgentDto>;

export const SAMPLE_FLEET: FleetResponse = {
	agents: [
		{
			...SAMPLE_AGENT_BASE,
			name: "Sample survival server",
			serverId: "sample-server-1",
			slug: "sample-survival",
		},
		{
			...SAMPLE_AGENT_BASE,
			name: "Sample weekend world",
			serverId: "sample-server-2",
			slug: "sample-weekend",
		},
		{
			...SAMPLE_AGENT_BASE,
			name: "Sample creative server",
			serverId: "sample-server-3",
			slug: "sample-creative",
		},
	],
	currentBuildId: SAMPLE_BUILD,
	provisioner: { concurrency: 4, hetznerBackoffUntil: null, running: 0 },
	rollouts: [],
	summary: {
		byBuildId: { [SAMPLE_BUILD]: 3 },
		connected: 3,
		egressMissing: 0,
		outdated: 0,
		total: 3,
	},
};

export const SAMPLE_PRICE_WATCH: PriceWatchAdmin = {
	acceptedAt: null,
	fetchError: null,
	fx: {
		aboveBuffer: false,
		buffered: 1.1,
		date: null,
		error: null,
		live: 1.1,
		used: 1.1,
	},
	items: [
		{
			costCents: 400,
			field: "priceMonthlyCents",
			id: "spark",
			key: "plan:spark:eu",
			kind: "plan",
			margin: 0.5,
			paused: false,
			priceCents: 800,
			sellable: true,
			unit: "plan:spark:eu",
			zone: "eu",
		},
		{
			costCents: 50,
			field: "priceMonthlyCents",
			id: "static-ip",
			key: "addon:static-ip",
			kind: "addon",
			margin: 0.5,
			paused: false,
			priceCents: 100,
			sellable: true,
			unit: "addon:static-ip",
			zone: null,
		},
	],
	notices: {},
	pending: null,
	problems: [],
	summary: {
		bookVersion: 0,
		checkedAt: SAMPLE_TIME,
		paused: [],
		pendingVersion: null,
		status: "ok",
	},
	versions: [],
};

export const SAMPLE_PRIORITY_ACCOUNTS: PriorityAccountDto[] = [
	{
		email: "first.customer@example.com",
		name: "Sample customer",
		paidUntil: null,
		payWith: "plan",
		since: SAMPLE_TIME,
		userId: "sample-user-1",
	},
	{
		email: "second.customer@example.com",
		name: null,
		paidUntil: "2099-01-01T00:00:00.000Z",
		payWith: "credits",
		since: SAMPLE_TIME,
		userId: "sample-user-2",
	},
];

export const SAMPLE_STAFF: StaffMemberDto[] = [
	{
		email: "first.admin@example.com",
		id: "sample-user-1",
		methods: { authenticator: true, passkey: false },
		name: "Sample admin",
		you: true,
	},
	{
		email: "second.admin@example.com",
		id: "sample-user-2",
		methods: { authenticator: false, passkey: true },
		name: "Sample admin",
		you: false,
	},
];

export const SAMPLE_UNPAID_ACCOUNTS: UnpaidAccountDto[] = [
	{
		email: "first.customer@example.com",
		invoices: [
			{
				orderId: null,
				reason: "payment past due",
				since: SAMPLE_TIME,
				subscriptionId: "00000000-0000-0000-0000-000000000000",
			},
		],
		name: "Sample customer",
		userId: "sample-user-1",
	},
];
