import type { ServerStatus } from "@alchemy/shared/api";
import type { GameId } from "@alchemy/shared/games";
import type { LocationId, PlanId } from "@alchemy/shared/plans";
import type { ExtraPort } from "@alchemy/shared/ports";
import type { PowerState } from "@alchemy/shared/protocol";
import type { PublicStatusSettings } from "@alchemy/shared/public-status";
import type { SteamUpdateSettings } from "@alchemy/shared/steam-updates";
import {
	UNRESPONSIVE_ACTIONS,
	type UnresponsiveAction,
} from "@alchemy/shared/unresponsive";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

import { addAccountEventsIndex } from "./game-server-account-events";
import {
	BILLING_MODES,
	type GameServerBilling,
	gameServerBillingReviewPaths,
} from "./game-server-billing";
import {
	type GameServerSiblingFields,
	gameServerSiblingPaths,
} from "./game-server-host";
import type {
	CustomDomainFields,
	GameServerAdopted,
	GameServerAgentInfo,
	GameServerComplimentary,
	GameServerEula,
	GameServerHetzner,
	GameServerLastCrash,
	GameServerOwnershipTransfer,
	GameServerQuarantine,
	GameServerTrial,
	GameServerValueCapacity,
	GameServerWakeCapacity,
	GameServerWakeRequest,
} from "./game-server-parts";
import {
	type GameServerPlanAddons,
	gameServerPlanAddonsSchema,
} from "./game-server-plan-addons";

const { Schema } = mongoose;

export const DESIRED_STATES = ["running", "hibernated", "deleted"] as const;
export type DesiredState = (typeof DESIRED_STATES)[number];

export const SERVER_STATUSES: readonly ServerStatus[] = [
	"pending_payment",
	"queued",
	"provisioning",
	"installing",
	"active",
	"hibernating",
	"hibernated",
	"waking",
	"unreachable",
	"suspended",
	"deleting",
	"deleted",
	"error",
];

/** Statuses of a server that is gone or going (its resources are freed). */
export const GONE_SERVER_STATUSES: readonly ServerStatus[] = [
	"deleting",
	"deleted",
];

const POWER_STATES: readonly PowerState[] = [
	"installing",
	"starting",
	"running",
	"stopping",
	"stopped",
	"crashed",
];

export type * from "./game-server-parts";

export interface GameServerFields extends GameServerSiblingFields {
	/**
	 * Billable units of the add-ons paid with the plan that have no switch
	 * handler, by add-on id (`{ "database-mysql": 2 }`). Absent: none. The
	 * usage meter bills each unit every minute.
	 */
	addonUnits?: Map<string, number>;
	/** A hand-installed machine Alchemy never bills or deletes; null otherwise. */
	adopted?: GameServerAdopted | null;
	/** v4 F4: the connected agent's build and health; null before the first v4 hello. */
	agent: GameServerAgentInfo | null;
	agentConnected: boolean;
	/**
	 * VM primary IPv4 reported by the agent's hello (Hetzner metadata). Used
	 * with `agentRemoteIp` for AGENT_IP_BINDING (v3 H10).
	 */
	agentPublicIpv4: string | null;
	/** Remote address of the last accepted agent tunnel (v3 H10). */
	agentRemoteIp: string | null;
	/** sha256 (hex) of the agent token currently accepted by the tunnel. */
	agentTokenHash: string | null;
	/**
	 * sha256 (hex) of a freshly rotated token that is being rolled out by a
	 * running provision job. Accepted alongside `agentTokenHash` until the job
	 * succeeds (then promoted) so a failed deploy never locks the agent out.
	 */
	agentTokenHashNext: string | null;
	/** v8: back up before each sleep (absent in older documents = on). */
	autoBackupOnSleep?: boolean | null;
	autoHibernate: { enabled: boolean; idleMinutes: number };
	/**
	 * Wake-on-connect (F1). The schema default is false so documents created
	 * before v2 read as disabled; the create route sets true for new servers.
	 */
	autoWake: { enabled: boolean };
	billing: GameServerBilling;
	/**
	 * Issue #99: the capacity tier the server was bought as. "value": the
	 * Value price on the cheapest capacity in stock (`valueCapacity`);
	 * absent or "performance": the plan as is.
	 */
	capacityTier?: "performance" | "value" | null;
	/** Operator-created, outside billing (`admin-servers.ts`); null / absent otherwise. */
	complimentary?: GameServerComplimentary | null;
	/**
	 * The stored config changed while the game was running (e.g. the v3 H1
	 * RCON password migration); the next tunnel `ready` pushes `config.apply`
	 * with a restart, then clears the flag.
	 */
	configApplyPending: boolean;
	createdAt: Date;
	/** v4 F5: customer domains (at most MAX_CUSTOM_DOMAINS_PER_SERVER). */
	customDomains: CustomDomainFields[];
	deletedAt: Date | null;
	desiredState: DesiredState;
	/**
	 * v5 B7: EULA acceptance for games with an `eula`. Absent on servers
	 * created before v5 (legacy: they keep running with the EULA env until
	 * a user restarts or redeploys them, which needs acceptance first).
	 */
	eula?: GameServerEula;
	/** v4 F13: extra public ports. */
	extraPorts: ExtraPort[];
	/** Plan add-ons: id of the main server this one is an extra server of. */
	extraServerOf?: string | null;
	/**
	 * GB of extra storage billed (the data disk above what the plan
	 * includes, kept on a move to a smaller plan). Absent or 0: off. Only a
	 * plan change writes it.
	 */
	extraStorageGb?: number;
	gameId: GameId;
	/** Server group label set by the owner (`@alchemy/shared/server-groups`); absent or null when in none. */
	group?: string | null;
	hetzner: GameServerHetzner;
	hostname: string | null;
	/** #64: the create request's `Idempotency-Key`; absent without one. */
	idempotencyKey?: string;
	ipv4: string | null;
	ipv6: string | null;
	/**
	 * v7 P1: summary of the newest crash incident (`CrashIncident`), for
	 * `GameServerDto.lastCrash` without a lookup. Absent before the first crash.
	 */
	lastCrash?: GameServerLastCrash | null;
	/** v4 F7: Minecraft version from the last "Starting minecraft server version" line. */
	lastRunVersion: string | null;
	lastSeenAt: Date | null;
	/** Local provisioner driver only: TCP port of the simulated game. */
	localPort: number | null;
	location: LocationId;
	/** When the machine was found deleted outside Alchemy; null while it exists. */
	machineGoneAt?: Date | null;
	name: string;
	/** A pending ownership transfer; null or absent when there is none. */
	ownershipTransfer?: GameServerOwnershipTransfer | null;
	/** Target plan of an in-progress plan change (F6); cleared when applied. */
	pendingPlanId: PlanId | null;
	/** Plan add-ons (extra memory, extra servers); absent: none. */
	planAddons?: GameServerPlanAddons | null;
	planId: PlanId;
	powerState: PowerState | null;
	/** v4 F12: public status page settings (off by default). */
	publicStatus: PublicStatusSettings;
	/**
	 * v5 M4: an operator moved the Floating IP off the waker (abuse / DDoS
	 * on the wake address); auto-wake stays off until it is lifted.
	 */
	quarantine?: GameServerQuarantine | null;
	/**
	 * v5 B1: when the owner of a non-sellable plan (Inferno, Titan) was told
	 * about the free move to its successor; null until then.
	 */
	retiredPlanNoticeAt?: Date | null;
	/**
	 * v5 B3: Hetzner server type of the current VM when it differs from the
	 * plan's (a CPX capacity fallback wake); null otherwise. Cleared when the
	 * VM is removed (hibernate, destroy).
	 */
	serverTypeOverride?: string | null;
	/** v4 F9: SFTP enabled by the owner. */
	sftpEnabled: boolean;
	/** #88: SFTP revokes (user ids, `"*"` = all) to send when the agent is ready. */
	sftpRevokePending?: string[];
	slug: string;
	/**
	 * v5 B2: the Static IP + wake-on-connect add-on. Absent on servers
	 * created before v5 (they all have a Floating IP: read as true); new
	 * servers store it explicitly (default false). Trials are always false.
	 */
	staticIp?: boolean;
	status: ServerStatus;
	statusMessage: string | null;
	/** Steam game update settings (parity gap 23); absent until first used. */
	steamUpdates?: SteamUpdateSettings | null;
	/** v4 F5: vanity label (`<label>.<GS_DNS_ZONE>`); absent when unset. */
	subdomain?: string | null;
	/** Set when billing lapsed; the server is hibernated and locked until paid. */
	suspendedAt: Date | null;
	/** v4 F10: free-trial state; null for paid servers. */
	trial: GameServerTrial | null;
	/**
	 * Hung server detection: what happens when the running game stops
	 * answering. Absent or null = `DEFAULT_UNRESPONSIVE_ACTION` (read with
	 * `unresponsiveAction` from `@alchemy/shared/unresponsive`).
	 */
	unresponsive?: { action: UnresponsiveAction } | null;
	updatedAt: Date;
	userId: string;
	/** Issue #99: where a Value server's compute is; null / absent for others. */
	valueCapacity?: GameServerValueCapacity | null;
	variables: Map<string, string>;
	/**
	 * v5 H3: when the current VM was created (the start of the job that
	 * created it); null while no VM exists or before v5.
	 */
	vmCreatedAt?: Date | null;
	/** v5 B3: a wake waiting for capacity; null otherwise. */
	wakeCapacity?: GameServerWakeCapacity | null;
	/**
	 * v6 L13: the open wake request (set when a wake is queued, cleared when
	 * the agent first reports the game running), observed into the
	 * `alchemy_wake_to_ready_seconds` histogram.
	 */
	wakeRequest?: GameServerWakeRequest | null;
	/** When `wakerReservedId` was set (old reservations stop counting). */
	wakerReservedAt?: Date | null;
	/**
	 * v5 H5: waker a hibernate in flight was routed to (set when the job
	 * resolves its waker, cleared when the job ends), so concurrent
	 * hibernates count it before `wakerServerId` is written.
	 */
	wakerReservedId?: string | null;
	/**
	 * Hetzner id of the waker VM the Floating IP was routed to by the last
	 * successful hibernate (F1); null while running or without a waker.
	 */
	wakerServerId: string | null;
}

const customDomainSchema = new Schema<CustomDomainFields>(
	{
		createdAt: { default: Date.now, type: Date },
		failures: { default: 0, type: Number },
		host: { required: true, type: String },
		lastCheckedAt: { default: null, type: Date },
		lastError: { default: null, type: String },
		status: { default: "pending", type: String },
		verifiedAt: { default: null, type: Date },
		verifyToken: { required: true, type: String },
	},
	{ _id: false }
);

const extraPortSchema = new Schema<ExtraPort>(
	{
		label: { required: true, type: String },
		port: { required: true, type: Number },
		preset: { default: null, type: String },
		protocol: { required: true, type: String },
	},
	{ _id: false }
);

/** Hung server detection setting: only a known action is stored. */
const unresponsiveSchema = new Schema<{ action: UnresponsiveAction }>(
	{ action: { enum: UNRESPONSIVE_ACTIONS, required: true, type: String } },
	{ _id: false }
);

const gameServerSchema = new Schema<GameServerFields>(
	{
		// No default: absent means no add-on is billed by units.
		addonUnits: { of: { min: 0, type: Number }, type: Map },
		adopted: { default: null, type: Schema.Types.Mixed },
		agent: { default: null, type: Schema.Types.Mixed },
		agentConnected: { default: false, type: Boolean },
		agentPublicIpv4: { default: null, type: String },
		agentRemoteIp: { default: null, type: String },
		agentTokenHash: { default: null, type: String },
		agentTokenHashNext: { default: null, type: String },
		autoBackupOnSleep: { default: true, type: Boolean },
		autoHibernate: {
			enabled: { default: true, type: Boolean },
			idleMinutes: { default: 15, max: 1440, min: 5, type: Number },
		},
		autoWake: {
			enabled: { default: false, type: Boolean },
		},
		billing: {
			checkoutId: { default: null, type: String },
			currentPeriodEnd: { default: null, type: Date },
			meteredThrough: { default: null, type: Date },
			// Money review #13: no default (it was "free", a trial leftover). The
			// create route always names the mode (`serverBillingMode`).
			mode: { enum: BILLING_MODES, required: true, type: String },
			pendingMeter: { default: null, type: Schema.Types.Mixed },
			pendingUpgradePlanId: { default: null, type: String },
			polarCustomerId: { default: null, type: String },
			staticIpCheckoutId: { default: null, type: String },
			staticIpRequested: { default: false, type: Boolean },
			staticIpSubscriptionId: { default: null, type: String },
			subscriptionId: { default: null, type: String },
			vmRoundUps: { default: () => [], type: [Schema.Types.Mixed] },
			...gameServerBillingReviewPaths,
		},
		// No default: absent means Performance (every server before #99).
		capacityTier: { enum: ["performance", "value", null], type: String },
		complimentary: { default: null, type: Schema.Types.Mixed },
		configApplyPending: { default: false, type: Boolean },
		customDomains: { default: () => [], type: [customDomainSchema] },
		deletedAt: { default: null, type: Date },
		desiredState: { default: "running", enum: DESIRED_STATES, type: String },
		// No default: absent marks a pre-v5 (legacy) server.
		eula: {
			default: undefined,
			type: new Schema<GameServerEula>(
				{
					acceptedAt: { default: null, type: Date },
					acceptedBy: { default: null, type: String },
				},
				{ _id: false }
			),
		},
		extraPorts: { default: () => [], type: [extraPortSchema] },
		// No default: the partial index only covers extra servers.
		extraServerOf: { type: String },
		// No default: absent means no extra storage.
		extraStorageGb: { min: 0, type: Number },
		gameId: { required: true, type: String },
		group: { default: null, maxlength: 32, type: String },
		hetzner: {
			firewallId: { default: null, type: String },
			floatingIpId: { default: null, type: String },
			serverId: { default: null, type: String },
			hostKeyFingerprint: { default: null, type: String },
			volumeGb: { default: null, type: Number },
			volumeId: { default: null, type: String },
		},
		hostname: { default: null, type: String },
		ipv4: { default: null, type: String },
		ipv6: { default: null, type: String },
		lastCrash: { default: undefined, type: Schema.Types.Mixed },
		lastRunVersion: { default: null, type: String },
		lastSeenAt: { default: null, type: Date },
		localPort: { default: null, type: Number },
		location: { required: true, type: String },
		machineGoneAt: { default: null, type: Date },
		name: {
			maxlength: 48,
			minlength: 2,
			required: true,
			trim: true,
			type: String,
		},
		ownershipTransfer: { default: null, type: Schema.Types.Mixed },
		...gameServerSiblingPaths,
		pendingPlanId: { default: null, type: String },
		// No default: absent means none (most servers).
		planAddons: { type: gameServerPlanAddonsSchema },
		planId: { required: true, type: String },
		powerState: { default: null, enum: [...POWER_STATES, null], type: String },
		publicStatus: {
			enabled: { default: false, type: Boolean },
			publicWake: { default: false, type: Boolean },
			showPlayerNames: { default: false, type: Boolean },
		},
		idempotencyKey: { type: String },
		quarantine: { default: null, type: Schema.Types.Mixed },
		retiredPlanNoticeAt: { default: null, type: Date },
		serverTypeOverride: { default: null, type: String },
		sftpEnabled: { default: false, type: Boolean },
		sftpRevokePending: { default: () => [], type: [String] },
		slug: { required: true, type: String, unique: true },
		status: {
			default: "pending_payment",
			enum: SERVER_STATUSES,
			required: true,
			type: String,
		},
		// No default: absent marks a pre-v5 server (Floating IP, read as true).
		staticIp: { type: Boolean },
		statusMessage: { default: null, type: String },
		steamUpdates: { default: null, type: Schema.Types.Mixed },
		// No default: the unique partial index only covers string labels.
		subdomain: { type: String },
		suspendedAt: { default: null, type: Date },
		trial: { default: null, type: Schema.Types.Mixed },
		unresponsive: { default: null, type: unresponsiveSchema },
		userId: { required: true, type: String },
		valueCapacity: { default: null, type: Schema.Types.Mixed },
		variables: { default: () => new Map(), of: String, type: Map },
		vmCreatedAt: { default: null, type: Date },
		wakeCapacity: { default: null, type: Schema.Types.Mixed },
		wakeRequest: { default: null, type: Schema.Types.Mixed },
		wakerReservedAt: { default: null, type: Date },
		wakerReservedId: { default: null, type: String },
		wakerServerId: { default: null, type: String },
	},
	{ collection: "game_server", timestamps: true }
);

// Key order matters (equality first, then sort): biome's useSortedKeys is
// off for this directory (v3 H8).
/** Owned servers, newest first (dashboard). */
gameServerSchema.index({ userId: 1, createdAt: -1 });
/** Waker assignments: a location's hibernated servers routed to a waker. */
gameServerSchema.index({ location: 1, status: 1, wakerServerId: 1 });
gameServerSchema.index({ status: 1 });
gameServerSchema.index({ ipv4: 1, location: 1 });
gameServerSchema.index({ "billing.subscriptionId": 1 }, { sparse: true });
/** v5 B2: the Static IP add-on subscription of a server. */
gameServerSchema.index(
	{ "billing.staticIpSubscriptionId": 1 },
	{
		name: "static_ip_subscription",
		partialFilterExpression: {
			"billing.staticIpSubscriptionId": { $type: "string" },
		},
	}
);
/** Money review #2: the unpaid-server grace sweep. */
gameServerSchema.index(
	{ "billing.unpaidSince": 1 },
	{
		name: "unpaid_since",
		partialFilterExpression: { "billing.unpaidSince": { $type: "date" } },
	}
);
/** #64: a retried create returns the server its key made, never a second. */
gameServerSchema.index(
	{ userId: 1, idempotencyKey: 1 },
	{
		name: "user_idempotency_key_unique",
		partialFilterExpression: { idempotencyKey: { $type: "string" } },
		unique: true,
	}
);
/** v4 F5: one server per vanity label. */
gameServerSchema.index(
	{ subdomain: 1 },
	{
		name: "subdomain_unique",
		partialFilterExpression: { subdomain: { $type: "string" } },
		unique: true,
	}
);
/** v4 F5: a custom domain belongs to one server. */
gameServerSchema.index(
	{ "customDomains.host": 1 },
	{
		name: "custom_domain_unique",
		partialFilterExpression: { "customDomains.host": { $type: "string" } },
		unique: true,
	}
);
/** Plan add-ons: the extra servers of a server. */
gameServerSchema.index(
	{ extraServerOf: 1 },
	{
		name: "extra_server_of",
		partialFilterExpression: { extraServerOf: { $type: "string" } },
	}
);
/** v4 F4: fleet views by agent build. */
gameServerSchema.index({ "agent.buildId": 1 }, { sparse: true });
/** v4 F10: trial metering and inactivity sweeps. */
gameServerSchema.index({ "trial.active": 1 }, { sparse: true });
addAccountEventsIndex(gameServerSchema);

/** Pre-v3 index with alphabetised keys; dropped by `syncIndexes`. */
export const OBSOLETE_GAME_SERVER_INDEXES = ["createdAt_-1_userId_1"];

export type GameServerDoc = HydratedDocument<GameServerFields>;

export const GameServer: Model<GameServerFields> =
	(mongoose.models.GameServer as Model<GameServerFields> | undefined) ??
	mongoose.model<GameServerFields>("GameServer", gameServerSchema);
