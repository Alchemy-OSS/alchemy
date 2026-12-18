import { resolve } from "node:path";
import { z } from "zod";
import { AGENT_VERSION } from "./version";

const HTTP_URL = /^https?:\/\//i;
const TRAILING_SLASHES = /\/+$/;
/** Plain file name fragments only: they become find, tar and zip patterns. */
const HIDDEN_NAMES = /^[A-Za-z0-9._,\s-]*$/;
/** The AGENT_HIDDEN_NAMES value that hides nothing on purpose. */
const HIDDEN_NAMES_NONE = "none";
/** A plain unit name: no options, paths or globs reach systemctl. */
const SYSTEMD_UNIT = /^[A-Za-z0-9][A-Za-z0-9@._-]{0,200}$/;

const BooleanFlag = z
	.enum(["true", "false", "1", "0"])
	.default("false")
	.transform((value) => value === "true" || value === "1");

const EnvObject = z.object({
	/**
	 * v4 F2, dev/MinIO only: accept plain-http presigned backup URLs to
	 * loopback or private hosts.
	 */
	AGENT_ALLOW_INSECURE_BACKUP_URLS: BooleanFlag,
	AGENT_BACKUP_DIR: z.string().min(1).default("/mnt/gamevol/backups"),
	AGENT_CONTROL_PLANE_URL: z
		.string()
		.url()
		.refine((value) => HTTP_URL.test(value), {
			message: "must be an http(s) URL",
		}),
	AGENT_DATA_DIR: z.string().min(1).default("/mnt/gamevol/data"),
	/**
	 * v5 e2e seam: write the game's host pid to this file while it runs.
	 * Refused when `NODE_ENV=production`.
	 */
	AGENT_E2E_PID_FILE: z.string().min(1).optional(),
	/**
	 * Comma separated name fragments the file manager, search, archives and
	 * backups never show or read (files that hold keys or passwords), on top
	 * of the agent's own temp files. Required on the systemd runtime (an
	 * adopted server), where `none` states on purpose that nothing is hidden.
	 */
	AGENT_HIDDEN_NAMES: z
		.string()
		.regex(HIDDEN_NAMES, "must be file name fragments separated by commas")
		.optional(),
	AGENT_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
	/** Hetzner metadata service base URL; empty string disables the lookup. */
	AGENT_METADATA_URL: z
		.string()
		.default("http://169.254.169.254/hetzner/v1/metadata"),
	AGENT_PROCESS_COMMAND: z.string().optional(),
	/**
	 * Address the player and stats queries use (default 127.0.0.1). Source
	 * games bound to a public address do not answer on loopback.
	 */
	AGENT_QUERY_HOST: z.string().min(1).optional(),
	/**
	 * v3 H5 production flag: only run images pinned by digest
	 * (`repo@sha256:…`) and never fall back to a cached tag.
	 */
	AGENT_REQUIRE_IMAGE_DIGEST: BooleanFlag,
	/**
	 * `game` (default): a game server's agent. `node`: a Ryu node's agent,
	 * which runs only the node's workload (./node/node-agent.ts).
	 */
	AGENT_ROLE: z.enum(["game", "node"]).default("game"),
	AGENT_RUNTIME: z.enum(["docker", "process", "systemd"]).default("docker"),
	AGENT_SERVER_ID: z.string().min(1),
	/**
	 * v4 F9: directory of the SFTP host key (default: the state dir; the
	 * launcher in service.ts mirrors it to the Volume so the key survives
	 * hibernation and VM replacement).
	 */
	AGENT_SFTP_HOST_KEY_DIR: z.string().min(1).optional(),
	AGENT_STATE_DIR: z.string().min(1).default("/var/lib/alchemy-agent"),
	AGENT_STATS_INTERVAL_MS: z.coerce
		.number()
		.int()
		.min(100)
		.max(600_000)
		.default(5000),
	/**
	 * systemd runtime: a FIFO the unit reads as its stdin (StandardInput=file:),
	 * kept open by a separate unit. Without it the console is read-only.
	 */
	AGENT_SYSTEMD_CONSOLE: z.string().min(1).optional(),
	/** systemd runtime: the existing unit that runs the game (an adopted server). */
	AGENT_SYSTEMD_UNIT: z.string().min(1).optional(),
	AGENT_TOKEN: z.string().min(8),
});

/** Non-`AGENT_*` variables {@link parseAgentConfig} reads. */
const EXTRA_ENV_KEYS = ["NODE_ENV"] as const;

/**
 * Every environment variable {@link parseAgentConfig} (and so
 * `loadAgentConfigFromEnv`) reads, for the env-docs drift check (v7 M14).
 */
export const AGENT_ENV_KEYS: readonly string[] = [
	...Object.keys(EnvObject.shape),
	...EXTRA_ENV_KEYS,
];

const ProcessEnvSchema = EnvObject.refine(
	(env) =>
		env.AGENT_RUNTIME !== "process" ||
		(env.AGENT_PROCESS_COMMAND ?? "").trim().length > 0,
	{
		message: 'AGENT_PROCESS_COMMAND is required when AGENT_RUNTIME="process"',
		path: ["AGENT_PROCESS_COMMAND"],
	}
);

const SystemdEnvSchema = ProcessEnvSchema.refine(
	(env) =>
		env.AGENT_RUNTIME !== "systemd" ||
		SYSTEMD_UNIT.test(env.AGENT_SYSTEMD_UNIT ?? ""),
	{
		message:
			'AGENT_SYSTEMD_UNIT must name a unit (like "game.service") when AGENT_RUNTIME="systemd"',
		path: ["AGENT_SYSTEMD_UNIT"],
	}
);

/**
 * An adopted server (systemd runtime) holds the host's own key and password
 * files, so a missing AGENT_HIDDEN_NAMES fails closed instead of quietly
 * hiding nothing. `none` is the explicit opt-out.
 */
const EnvSchema = SystemdEnvSchema.refine(
	(env) =>
		env.AGENT_RUNTIME !== "systemd" ||
		splitHiddenNames(env.AGENT_HIDDEN_NAMES).length > 0 ||
		isHiddenNamesOptOut(env.AGENT_HIDDEN_NAMES),
	{
		message:
			'AGENT_HIDDEN_NAMES is required when AGENT_RUNTIME="systemd": list the names of files that hold keys or passwords, or set it to "none"',
		path: ["AGENT_HIDDEN_NAMES"],
	}
);

/** `AGENT_HIDDEN_NAMES=none`: nothing hidden, on purpose. */
function isHiddenNamesOptOut(value: string | undefined): boolean {
	return value?.trim().toLowerCase() === HIDDEN_NAMES_NONE;
}

function splitHiddenNames(value: string | undefined): string[] {
	if (isHiddenNamesOptOut(value)) {
		return [];
	}
	return (value ?? "")
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
}

export interface AgentConfigShape {
	agentVersion: string;
	/** Accept http presigned backup URLs to private hosts (v4 F2, dev only). */
	allowInsecureBackupUrls: boolean;
	/** Absolute directory holding backup archives + metadata sidecars. */
	backupDir: string;
	/** http(s) base URL of the control plane. */
	controlPlaneUrl: string;
	/** Absolute game data root (bind-mounted into the container). */
	dataDir: string;
	/** Absolute path of the e2e `game.pid` file (v5 seam), or null. */
	e2ePidFile: string | null;
	/** Name fragments hidden from files, search, archives and backups. */
	hiddenNames: string[];
	logLevel: "debug" | "info" | "warn" | "error";
	/** Hetzner metadata base URL, or null to skip public IP discovery. */
	metadataUrl: string | null;
	/** Shell command for the "process" runtime (null for docker). */
	processCommand: string | null;
	/** Host for player and stats queries, or null for 127.0.0.1. */
	queryHost: string | null;
	/** Refuse images that are not pinned by digest (v3 H5, production). */
	requireImageDigest: boolean;
	/** `node`: the agent of a Ryu node (workload only); `game`: a game server's. */
	role: "game" | "node";
	runtime: "docker" | "process" | "systemd";
	serverId: string;
	/** Absolute directory of the SFTP host key (v4 F9). */
	sftpHostKeyDir: string;
	/** Absolute directory for persisted agent state (last config, desired power state). */
	stateDir: string;
	statsIntervalMs: number;
	/** systemd runtime: the console FIFO, or null (read-only console). */
	systemdConsole: string | null;
	/** systemd runtime: the unit the agent follows, or null. */
	systemdUnit: string | null;
	token: string;
}

/** Parse and validate agent configuration from environment variables. Throws a readable error. */
export function parseAgentConfig(
	env: Record<string, string | undefined>
): AgentConfigShape {
	const cleaned: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		if (key.startsWith("AGENT_") && value !== undefined && value !== "") {
			cleaned[key] = value;
		}
	}
	if (env.AGENT_METADATA_URL === "") {
		cleaned.AGENT_METADATA_URL = "";
	}
	const parsed = EnvSchema.safeParse(cleaned);
	if (!parsed.success) {
		const issues = parsed.error.issues
			.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
			.join("; ");
		throw new Error(`Invalid agent configuration: ${issues}`);
	}
	const e = parsed.data;
	if (e.AGENT_E2E_PID_FILE && env.NODE_ENV === "production") {
		throw new Error(
			"Invalid agent configuration: AGENT_E2E_PID_FILE is a test-only seam and is refused when NODE_ENV=production"
		);
	}
	const dataDir = resolve(e.AGENT_DATA_DIR);
	const stateDir = resolve(e.AGENT_STATE_DIR);
	const sftpHostKeyDir = e.AGENT_SFTP_HOST_KEY_DIR
		? resolve(e.AGENT_SFTP_HOST_KEY_DIR)
		: stateDir;
	return {
		agentVersion: AGENT_VERSION,
		allowInsecureBackupUrls: e.AGENT_ALLOW_INSECURE_BACKUP_URLS,
		backupDir: resolve(e.AGENT_BACKUP_DIR),
		controlPlaneUrl: e.AGENT_CONTROL_PLANE_URL.replace(TRAILING_SLASHES, ""),
		dataDir,
		e2ePidFile: e.AGENT_E2E_PID_FILE ? resolve(e.AGENT_E2E_PID_FILE) : null,
		hiddenNames: splitHiddenNames(e.AGENT_HIDDEN_NAMES),
		logLevel: e.AGENT_LOG_LEVEL,
		metadataUrl:
			e.AGENT_METADATA_URL === ""
				? null
				: e.AGENT_METADATA_URL.replace(TRAILING_SLASHES, ""),
		processCommand: e.AGENT_PROCESS_COMMAND?.trim() || null,
		queryHost: e.AGENT_QUERY_HOST ?? null,
		requireImageDigest: e.AGENT_REQUIRE_IMAGE_DIGEST,
		role: e.AGENT_ROLE,
		runtime: e.AGENT_RUNTIME,
		serverId: e.AGENT_SERVER_ID,
		sftpHostKeyDir,
		stateDir,
		statsIntervalMs: e.AGENT_STATS_INTERVAL_MS,
		systemdConsole: e.AGENT_SYSTEMD_CONSOLE
			? resolve(e.AGENT_SYSTEMD_CONSOLE)
			: null,
		systemdUnit: e.AGENT_SYSTEMD_UNIT ?? null,
		token: e.AGENT_TOKEN,
	};
}

/** Build the tunnel WebSocket URL from the control plane base URL. */
export function tunnelUrl(
	controlPlaneUrl: string,
	connectPath: string
): string {
	const url = new URL(controlPlaneUrl);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	const base = url.pathname.replace(TRAILING_SLASHES, "");
	url.pathname = `${base}${connectPath}`;
	url.search = "";
	url.hash = "";
	return url.toString();
}
