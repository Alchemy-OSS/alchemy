/**
 * The part of the Alchemy API this MCP server may call, and nothing more.
 *
 * The real client (`Alchemy` from `@amajorai/alchemy-sdk`) fits this
 * interface, and so does a small fake in the tests.
 *
 * Only the fields a tool reads are named. Every string in an answer is still
 * treated as untrusted and cleaned before it leaves this process.
 *
 * `json` is the SDK's untyped request. Only the generated route tools call
 * it, each with the fixed method and path template of its own route from
 * `generated/tools.ts`; no tool lets the assistant choose a path. Session
 * and operator routes (API keys, sessions, account deletion, SFTP
 * passwords) are never in that table, and the API refuses them to a key.
 */
export interface AlchemyApi {
	backups: {
		create: (id: string, body: { name: string }) => Promise<unknown>;
		list: (id: string) => Promise<{ backups: BackupInfo[] }>;
	};
	files: {
		list: (id: string, path?: string) => Promise<{ entries: FileEntryInfo[] }>;
		read: (id: string, path: string) => Promise<string>;
		write: (id: string, path: string, content: string) => Promise<unknown>;
	};
	json: (
		method: RouteMethod,
		path: string,
		request: {
			body?: unknown;
			headers?: Record<string, string>;
			params?: Record<string, string>;
			query?: Record<string, boolean | number | string>;
		}
	) => Promise<unknown>;
	platform: {
		catalog: () => Promise<Record<string, unknown>>;
	};
	players: {
		list: (id: string) => Promise<PlayersInfo>;
	};
	schedules: {
		list: (id: string) => Promise<{ schedules: ScheduleInfo[] }>;
	};
	servers: {
		activity: (
			id: string,
			query?: { limit?: number }
		) => Promise<ActivityInfo[]>;
		command: (id: string, command: string) => Promise<unknown>;
		console: (id: string, query?: { lines?: number }) => Promise<string[]>;
		get: (id: string) => Promise<ServerInfo>;
		hibernate: (id: string) => Promise<unknown>;
		list: () => Promise<ServerInfo[]>;
		restart: (id: string) => Promise<unknown>;
		start: (id: string) => Promise<unknown>;
		stats: (id: string) => Promise<{
			state: string | null;
			stats: StatsInfo | null;
		}>;
		stop: (id: string) => Promise<unknown>;
		wake: (id: string) => Promise<unknown>;
	};
}

export type RouteMethod = "DELETE" | "GET" | "PATCH" | "POST" | "PUT";

export interface ServerInfo {
	autoHibernate: { enabled: boolean; idleMinutes: number };
	connectAddress: string | null;
	gameId: string;
	hostname: string | null;
	id: string;
	ipv4: string | null;
	ipv6: string | null;
	location: string;
	name: string;
	planId: string;
	powerState: string | null;
	staticIp?: boolean;
	status: string;
	statusMessage: string | null;
	variables: Record<string, string>;
}

export interface StatsInfo {
	cpuPercent: number;
	diskTotalBytes: number;
	diskUsedBytes: number;
	memoryBytes: number;
	memoryLimitBytes: number;
	players: { max: number; online: number } | null;
	uptimeSeconds: number;
}

export interface PlayersInfo {
	max: number;
	online: number;
	players: { name: unknown; pingMs: number | null }[];
	supported: boolean;
}

export interface FileEntryInfo {
	editable: boolean;
	modifiedAt: number;
	name: string;
	size: number;
	type: string;
}

export interface BackupInfo {
	createdAt: string;
	error: string | null;
	id: string;
	location: string;
	name: string;
	sizeBytes: number;
	status: string;
}

export interface ScheduleInfo {
	cron: string;
	enabled: boolean;
	id: string;
	lastRun: {
		finishedAt: string | null;
		log: string;
		startedAt: string;
		status: string;
	} | null;
	name: string;
	nextRunAt: string | null;
	onlyWhenEmpty: boolean;
	steps: {
		action?: string;
		command?: string;
		seconds?: number;
		type: string;
	}[];
	timezone: string;
}

export interface ActivityInfo {
	actor?: { name: string } | null;
	actorType?: string;
	createdAt: string;
	message: string;
	type: string;
}
