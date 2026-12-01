import type {
	ActivityInfo,
	AlchemyApi,
	BackupInfo,
	FileEntryInfo,
	PlayersInfo,
	ScheduleInfo,
	ServerInfo,
	StatsInfo,
} from "../src/api";
import { createToolbox, type ToolAnswer } from "../src/tools";

export const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";
export const SERVER_ID = "64f0c0ffee0123456789abcd";
/** The escape character that starts a terminal control sequence. */
export const ESC = String.fromCharCode(27);

/** What the fake API answers; a test replaces the parts it cares about. */
export interface World {
	activity: ActivityInfo[];
	backups: BackupInfo[];
	catalog: Record<string, unknown>;
	console: string[];
	/** Thrown by every call when set. */
	failure: unknown;
	fileContent: string;
	files: FileEntryInfo[];
	players: PlayersInfo;
	/** What `json` (the generated route tools) answers. */
	routeAnswer: unknown;
	schedules: ScheduleInfo[];
	server: ServerInfo;
	stats: StatsInfo | null;
	/** Thrown by `servers.stats` only. */
	statsFailure: unknown;
}

export function server(overrides: Partial<ServerInfo> = {}): ServerInfo {
	return {
		autoHibernate: { enabled: true, idleMinutes: 15 },
		connectAddress: "mc-abc123.play.example.com:25565",
		gameId: "minecraft-java",
		hostname: "mc-abc123.play.example.com",
		id: SERVER_ID,
		ipv4: "203.0.113.7",
		ipv6: null,
		location: "fsn1",
		name: "Friends SMP",
		planId: "ember",
		powerState: "running",
		staticIp: false,
		status: "active",
		statusMessage: null,
		variables: {},
		...overrides,
	};
}

export function file(overrides: Partial<FileEntryInfo> = {}): FileEntryInfo {
	return {
		editable: true,
		modifiedAt: 1_700_000_000_000,
		name: "server.properties",
		size: 1200,
		type: "file",
		...overrides,
	};
}

const CATALOG = {
	billingMode: "subscription",
	games: [
		{
			id: "tf2",
			variables: [
				{ key: "SRCDS_RCONPW", type: "secret" },
				{ key: "SRCDS_HOSTNAME", type: "string" },
				{ key: "FRIENDLY_NOTE", type: "secret" },
			],
		},
		{ id: "minecraft-java", variables: [{ key: "MOTD", type: "string" }] },
	],
	plans: [
		{
			dedicatedCpu: false,
			id: "ember",
			locations: ["fsn1"],
			memoryMb: 4096,
			name: "Ember",
			priceHibernatedHourlyCents: 0.2,
			priceHourlyCents: 2.5,
			priceMonthlyCents: 1200,
			sellable: true,
			supportedGames: ["minecraft-java"],
			vcpu: 2,
			volumeGb: 20,
		},
	],
};

export function world(overrides: Partial<World> = {}): World {
	return {
		activity: [],
		backups: [],
		catalog: CATALOG,
		console: [],
		failure: null,
		fileContent: "motd=Hello\n",
		files: [file()],
		players: { max: 20, online: 0, players: [], supported: true },
		routeAnswer: { ok: true },
		schedules: [],
		server: server(),
		stats: {
			cpuPercent: 12.5,
			diskTotalBytes: 20 * 1024 ** 3,
			diskUsedBytes: 5 * 1024 ** 3,
			memoryBytes: 2048 * 1024 ** 2,
			memoryLimitBytes: 4096 * 1024 ** 2,
			players: { max: 20, online: 3 },
			uptimeSeconds: 3600,
		},
		statsFailure: null,
		...overrides,
	};
}

/** An API that answers from a {@link World} and records every call. */
export function fakeApi(state: World) {
	const calls: unknown[][] = [];
	function answer<T>(name: string, args: unknown[], value: T): Promise<T> {
		calls.push([name, ...args]);
		return state.failure
			? Promise.reject(state.failure)
			: Promise.resolve(value);
	}
	const api: AlchemyApi = {
		backups: {
			create: (id, body) =>
				answer("backups.create", [id, body], { status: "creating" }),
			list: (id) => answer("backups.list", [id], { backups: state.backups }),
		},
		files: {
			list: (id, path) =>
				answer("files.list", [id, path], { entries: state.files }),
			read: (id, path) => answer("files.read", [id, path], state.fileContent),
			write: (id, path, content) =>
				answer("files.write", [id, path, content], { ok: true }),
		},
		json: (method, path, request) =>
			answer("json", [method, path, request], state.routeAnswer),
		platform: {
			catalog: () => answer("platform.catalog", [], state.catalog),
		},
		players: {
			list: (id) => answer("players.list", [id], state.players),
		},
		schedules: {
			list: (id) =>
				answer("schedules.list", [id], { schedules: state.schedules }),
		},
		servers: {
			activity: (id, query) =>
				answer("servers.activity", [id, query], state.activity),
			command: (id, command) =>
				answer("servers.command", [id, command], { ok: true }),
			console: (id, query) =>
				answer("servers.console", [id, query], state.console),
			get: (id) => answer("servers.get", [id], state.server),
			hibernate: (id) =>
				answer("servers.hibernate", [id], { status: "hibernating" }),
			list: () => answer("servers.list", [], [state.server]),
			restart: (id) => answer("servers.restart", [id], { ok: true }),
			start: (id) => answer("servers.start", [id], { ok: true }),
			stats: (id) => {
				calls.push(["servers.stats", id]);
				const failure = state.failure ?? state.statsFailure;
				return failure
					? Promise.reject(failure)
					: Promise.resolve({ state: "running", stats: state.stats });
			},
			stop: (id) => answer("servers.stop", [id], { ok: true }),
			wake: (id) => answer("servers.wake", [id], { status: "waking" }),
		},
	};
	return { api, calls };
}

export function toolbox(
	overrides: Partial<World> = {},
	options: { actionsEnabled?: boolean; purchasesEnabled?: boolean } = {}
) {
	const state = world(overrides);
	const fake = fakeApi(state);
	const logs: string[] = [];
	const box = createToolbox({
		actionsEnabled: options.actionsEnabled ?? false,
		api: fake.api,
		log: (line) => logs.push(line),
		purchasesEnabled: options.purchasesEnabled ?? false,
		secrets: [KEY],
	});
	// `state` can be changed between calls (a failure after a success).
	return { ...fake, box, logs, state };
}

/** The JSON of an answer. Fails the test when the answer is not JSON. */
export function parse(answer: ToolAnswer): {
	caution?: string;
	cautionFields?: string[];
	// biome-ignore lint/suspicious/noExplicitAny: tests read answers freely
	data: any;
	detail?: string;
	error?: { code: string; link?: string; message: string; next?: string };
} {
	return JSON.parse(answer.text);
}

/** An error shaped like the SDK's `ApiError`. */
export function apiError(status: number, code: string, message = code) {
	return Object.assign(new Error(`${message} (${status} ${code})`), {
		code,
		name: "ApiError",
		status,
	});
}
