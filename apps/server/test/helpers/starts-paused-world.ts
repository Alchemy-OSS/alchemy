import { expect } from "bun:test";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import { WAKER_HEADERS, WAKER_WAKE_PATH } from "@alchemy/shared/waker";
import { wakerNodeToken } from "@alchemy/shared/waker-token";

import type { AppConfig } from "../../src/config";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./app";
import { FakeAgent } from "./fake-agent";

/**
 * The world of the pause switch tests (`starts-paused-*.test.ts`): one
 * table of every HTTP path that starts a game, used twice. With the switch
 * on each path must answer {@link expectRefused} and change nothing; with
 * it off each path must behave as it does on main (`off`).
 */

/** The pinned answer of a refused start (the text is part of the contract). */
export const REFUSED_BODY = {
	error: {
		code: "starts_paused",
		message: "Starting new servers is paused for maintenance",
	},
} as const;

/** 503, the stable code and the exact text. */
export async function expectRefused(response: Response): Promise<void> {
	expect(response.status).toBe(503);
	expect(await response.json()).toEqual(REFUSED_BODY);
}

export const WAKER_TOKEN = "w".repeat(40);
const WAKER_ID = "4242";
export const OPS_EMAIL = "ops@example.test";

/** Config both lanes share, so only `startsPaused` differs between them. */
export const pathConfig = (startsPaused: boolean): Partial<AppConfig> => ({
	adminEmails: new Set([OPS_EMAIL]),
	agentBuildId: "new",
	dnsZone: "play.test",
	startsPaused,
	wakerToken: WAKER_TOKEN,
});

export const wakerHeaders = (): Record<string, string> => ({
	authorization: `Bearer ${wakerNodeToken(WAKER_TOKEN, "fsn1", WAKER_ID)}`,
	[WAKER_HEADERS.location]: "fsn1",
	[WAKER_HEADERS.serverId]: WAKER_ID,
	[WAKER_HEADERS.version]: "test",
});

type TestApp = ReturnType<typeof createTestApp>;

export interface PathContext {
	agent: FakeAgent | null;
	owner: TestUser;
	server: GameServerDoc;
	serverId: string;
	t: TestApp;
}

export interface StartPath {
	/**
	 * State the scripted agent says hello with; null: no agent (the server
	 * is asleep or the path needs none).
	 */
	agent: "running" | "stopped" | null;
	/** Features the scripted agent says hello with. */
	features?: string[];
	name: string;
	/** Today's behaviour, asserted with the switch off. */
	off: {
		/** A job of this action is queued. */
		job?: ProvisionAction;
		/** These RPCs reach the agent. */
		rpc?: string[];
		status: number;
	};
	request: (ctx: PathContext) => Response | Promise<Response>;
	/** Fields of the seeded server. */
	server?: Record<string, unknown>;
	/** Who asks (default: the owner); "ops" is an operator of ADMIN_EMAILS. */
	user?: "ops";
}

const ASLEEP = { desiredState: "hibernated", status: "hibernated" };
const PUBLIC_ASLEEP = {
	...ASLEEP,
	ipv4: "5.6.7.8",
	publicStatus: { enabled: true, publicWake: true, showPlayerNames: false },
	subdomain: "castle",
	wakerServerId: WAKER_ID,
};
const OUTDATED_AGENT = {
	agent: {
		buildId: "old",
		connectedAt: new Date(0),
		egress: "active",
		egressCheckedAt: null,
		features: [],
		hostname: "vm",
		protocolVersion: 1,
		version: "t",
	},
	agentConnected: true,
};

const post =
	(path: string, body?: unknown) =>
	({ owner, serverId, t }: PathContext) =>
		t.request(owner, "POST", `/api/servers/${serverId}${path}`, body);

/** Every HTTP path that starts a game, or restarts a running one. */
export const START_PATHS: StartPath[] = [
	{
		agent: null,
		name: "create (POST /api/servers)",
		off: { job: "deploy", status: 201 },
		request: ({ owner, t }) =>
			t.request(owner, "POST", "/api/servers", {
				acceptEula: true,
				gameId: "minecraft-java",
				location: "hel1",
				name: "Castle",
				planId: "ember",
			}),
	},
	{
		agent: null,
		name: "create an extra server (POST /plan-addons/servers)",
		// Off: the request reaches validation (an empty body is a 400).
		off: { status: 400 },
		request: post("/plan-addons/servers", {}),
	},
	{
		agent: "stopped",
		name: "power start",
		off: { rpc: ["power.start"], status: 200 },
		request: post("/power", { action: "start" }),
	},
	{
		agent: "running",
		name: "power restart",
		off: { rpc: ["power.restart"], status: 200 },
		request: post("/power", { action: "restart" }),
	},
	{
		agent: null,
		name: "power start of an asleep server (queues a wake)",
		off: { job: "wake", status: 202 },
		request: post("/power", { action: "start" }),
		server: ASLEEP,
	},
	{
		agent: null,
		name: "wake (POST /wake)",
		off: { job: "wake", status: 200 },
		request: post("/wake"),
		server: ASLEEP,
	},
	{
		agent: null,
		name: "public wake route (POST /api/public/servers/:label/wake)",
		off: { job: "wake", status: 200 },
		request: ({ t }) =>
			t.request(
				null,
				"POST",
				"/api/public/servers/castle/wake",
				{},
				{ origin: "https://app.test" }
			),
		server: PUBLIC_ASLEEP,
	},
	{
		agent: null,
		name: "wake-on-connect (waker POST /internal/waker/v1/wake)",
		off: { job: "wake", status: 200 },
		request: ({ t }) =>
			t.request(
				null,
				"POST",
				WAKER_WAKE_PATH,
				{ gameId: "minecraft-java", ip: "5.6.7.8", reason: "minecraft_login" },
				wakerHeaders()
			),
		server: PUBLIC_ASLEEP,
	},
	{
		agent: "running",
		name: "reinstall",
		off: { rpc: ["game.reinstall"], status: 200 },
		request: post("/reinstall", {}),
	},
	{
		agent: null,
		name: "redeploy",
		off: { job: "redeploy", status: 200 },
		request: post("/redeploy"),
	},
	{
		agent: "running",
		name: "backup restore of a running game",
		off: { rpc: ["backup.restore"], status: 200 },
		request: post("/backups/bk_1/restore"),
		server: { powerState: "running" },
	},
	{
		agent: "running",
		name: "version change of a running game",
		// Off: the request reaches validation (an empty body is a 400).
		off: { status: 400 },
		request: post("/version", {}),
		server: { powerState: "running" },
	},
	...(
		[
			["activate", { backup: false, name: "lobby" }],
			["reset", { backup: false }],
			["import", { backup: false, name: "castle", path: "uploads/castle.zip" }],
		] as const
	).map(
		([action, body]): StartPath => ({
			agent: "running",
			features: ["worlds"],
			name: `world ${action} of a running game`,
			off: {
				rpc: ["power.stop", `world.${action}`, "power.start"],
				status: 200,
			},
			request: post(`/worlds/${action}`, body),
			server: { powerState: "running" },
		})
	),
	{
		agent: "running",
		name: "modpack install",
		off: { status: 400 },
		request: post("/modpacks/install", {}),
	},
	{
		agent: "running",
		name: "Steam update now of a running game",
		off: { rpc: ["config.apply"], status: 200 },
		request: post("/steam-updates/update"),
		server: { gameId: "cs2", powerState: "running" },
	},
	{
		agent: "running",
		name: "variable change that restarts a running game",
		off: { rpc: ["config.apply"], status: 200 },
		request: ({ owner, serverId, t }) =>
			t.request(owner, "PATCH", `/api/servers/${serverId}`, {
				variables: { MAX_PLAYERS: "31" },
			}),
		server: { powerState: "running" },
	},
	{
		agent: null,
		name: "Static IP switched off on a running server (PATCH)",
		// Off: the server is hibernated and woken again without the address.
		off: { job: "wake", status: 200 },
		request: ({ owner, serverId, t }) =>
			t.request(owner, "PATCH", `/api/servers/${serverId}`, {
				staticIp: false,
			}),
		server: { staticIp: true },
	},
	{
		agent: null,
		name: "Static IP add-on removed from a running server (DELETE)",
		off: { job: "wake", status: 200 },
		request: ({ owner, serverId, t }) =>
			t.request(owner, "DELETE", `/api/servers/${serverId}/addons/static-ip`),
		server: { staticIp: true },
	},
	{
		agent: null,
		name: "plan change of a running server",
		off: { job: "wake", status: 200 },
		request: post("/plan", { planId: "blaze" }),
	},
	{
		agent: null,
		name: "checkout of an unpaid server",
		// Off, with billing disabled as in this world: 409 billing_disabled.
		off: { status: 409 },
		request: post("/checkout"),
		server: { status: "pending_payment" },
	},
	{
		agent: null,
		name: "fleet rollout (POST /api/admin/fleet/redeploy)",
		off: { job: "redeploy", status: 201 },
		request: ({ owner, t }) =>
			t.request(owner, "POST", "/api/admin/fleet/redeploy", {
				batchIntervalSeconds: 0,
				batchSize: 2,
				canaryPercent: 20,
			}),
		server: OUTDATED_AGENT,
		user: "ops",
	},
];

/** What the scripted agent answers to a world change. */
const WORLDS = {
	active: "world",
	layout: "java-split",
	worlds: [
		{
			active: true,
			dimensionPaths: [],
			layout: "java-split",
			modifiedAt: null,
			name: "world",
			path: "world",
			seed: null,
			sizeBytes: null,
		},
	],
};

/**
 * RPC handlers of the scripted agent: every RPC answers ok, and the power
 * RPCs move the state that `status.get` reports (as a real agent does).
 */
const agentHandlers = (initial: "running" | "stopped") => {
	let state = initial;
	const ok = () => ({ ok: true });
	const power = (next: "running" | "stopped") => () => {
		state = next;
		return { ok: true };
	};
	return {
		"backup.restore": ok,
		"config.apply": ok,
		"game.reinstall": ok,
		"power.kill": power("stopped"),
		"power.restart": power("running"),
		"power.start": power("running"),
		"power.stop": power("stopped"),
		"status.get": () => ({ config: null, state, stats: null }),
		"world.activate": () => WORLDS,
		"world.import": () => WORLDS,
		"world.reset": () => WORLDS,
	};
};

/** Seed one path's world: the app, the user, the server and its agent. */
export async function seedPath(
	path: Pick<StartPath, "agent" | "features" | "server" | "user">,
	startsPaused: boolean,
	handlers: Record<string, (params: unknown) => unknown> = {}
): Promise<PathContext> {
	const t = createTestApp({ config: pathConfig(startsPaused) });
	const owner = await createUser(path.user ?? "owner");
	const server = await createGameServer(owner.id, path.server);
	const serverId = server._id.toString();
	let agent: FakeAgent | null = null;
	if (path.agent) {
		agent = new FakeAgent(t.deps.hub, serverId, {
			features: path.features,
			handlers: { ...agentHandlers(path.agent), ...handlers },
		});
		await agent.connect(path.agent);
		agent.calls.length = 0;
	}
	return { agent, owner, server, serverId, t };
}

/** What a refused request must leave exactly as it was. */
export async function snapshot(): Promise<unknown> {
	const [servers, jobs, rollouts, backups] = await Promise.all([
		GameServer.find().sort({ _id: 1 }).lean(),
		ProvisionJob.find().sort({ _id: 1 }).lean(),
		FleetRollout.countDocuments(),
		BackupRecord.countDocuments(),
	]);
	return { backups, jobs, rollouts, servers };
}
