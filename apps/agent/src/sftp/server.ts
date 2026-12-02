import { createServer, type Server as NetServer, type Socket } from "node:net";
import type {
	SftpAuthParams,
	SftpAuthResult,
	SftpRuntime,
	SftpStatus,
} from "@alchemy/shared/sftp";
import {
	parseSftpUsername,
	SFTP_MAX_SESSIONS,
	SFTP_PORT,
	SFTP_SESSION_MAX_SECONDS,
} from "@alchemy/shared/sftp";
import type {
	AuthContext,
	ClientInfo,
	Connection,
	Server,
	SFTPWrapper,
} from "ssh2";
import { createLogger } from "../log";
import type { Owner } from "../owner";
import { Mutex } from "../util";
import { SftpFsHelper } from "./helper";
import {
	ensureHostKey,
	type HostKey,
	loadHostKey,
	type Ssh2Module,
} from "./hostkey";
import { FailureLimiter, ipRateKey, normalizeIp } from "./rate-limit";
import { serveSftpRequests } from "./requests";
import { hardClose, listenOn, peerKey, safeReject } from "./socket";

const log = createLogger("sftp");

/** Connections that have not authenticated yet. */
export const SFTP_MAX_PENDING_CONNECTIONS = 32;
/** Unauthenticated connections from one client address (IPv6: per /64). */
export const SFTP_MAX_PENDING_PER_IP = 4;
/**
 * Failed logins per client address (IPv6: per /64) within the last minute,
 * whatever the username, so a username-rotating flood is stopped locally
 * before it drains the control plane's per-server bucket.
 */
export const SFTP_AUTH_FAILURES_PER_IP_PER_MINUTE = 20;
/** An unauthenticated connection is closed after this. */
export const SFTP_AUTH_TIMEOUT_MS = 20_000;
/** Password attempts per connection. */
export const SFTP_MAX_AUTH_ATTEMPTS = 3;
const MAX_USERNAME_CHARS = 128;
const MAX_PASSWORD_CHARS = 256;

interface SessionInfo {
	expires: ReturnType<typeof setTimeout>;
	userId: string;
	write: boolean;
}

interface Conn {
	attempts: number;
	client: Connection;
	helper: Promise<SftpFsHelper> | null;
	ip: string;
	/** `ipRateKey(ip)`: per-address limits. */
	ipKey: string;
	session: SessionInfo | null;
	socket: Socket;
}

/** A TCP connection that has not authenticated yet. */
interface PendingSocket {
	ipKey: string;
	timer: ReturnType<typeof setTimeout>;
}

export interface SftpServerOptions {
	/** `sftp.auth` through the tunnel. */
	authenticate: (params: SftpAuthParams) => Promise<SftpAuthResult>;
	/** Whether the control plane can authenticate logins right now. */
	canAuthenticate: () => boolean;
	dataDir: string;
	/** True at the DISK_FULL_PERCENT level: writes answer FAILURE. */
	diskFull: () => boolean;
	/** Listen address (default "::", every IPv4 and IPv6 address). */
	host?: string;
	/** Directory of the persisted host key (on the Volume). */
	keyDir: string;
	/** Loads the ssh2 module (tests may inject a failing loader). */
	loadSsh2?: () => Promise<Ssh2Module>;
	maxSessions?: number;
	/** Listener or session count changed (health events). */
	onChange?: () => void;
	owner: () => Owner | null;
}

/**
 * SFTP-only SSH server (v4 F9, feature "sftp"). Password logins are
 * verified by the control plane (`sftp.auth` agent request); there is no
 * shell, exec, pty or forwarding (ssh2 rejects every channel and request
 * without a listener, and only `session` + `sftp` have one). Every file
 * operation runs in a per-connection helper that has dropped to the game
 * uid (see helper.ts); read-only sessions are refused writes in both
 * processes.
 */
export class SftpServer {
	private readonly options: SftpServerOptions;
	private readonly lock = new Mutex();
	private readonly limiter = new FailureLimiter();
	private readonly ipLimiter = new FailureLimiter(
		SFTP_AUTH_FAILURES_PER_IP_PER_MINUTE
	);
	private readonly connections = new Set<Conn>();
	/** Unauthenticated sockets, counted from TCP accept (before the SSH ident). */
	private readonly pending = new Map<Socket, PendingSocket>();
	/** Accepted sockets by remote address + port, to find a Connection's socket. */
	private readonly sockets = new Map<string, Socket>();
	private ssh2: Ssh2Module | null = null;
	private hostKey: HostKey | null = null;
	private fingerprint: string | null = null;
	private server: NetServer | null = null;
	private listeningPort: number | null = null;
	private configuredPort = SFTP_PORT;
	private unavailable = false;

	constructor(options: SftpServerOptions) {
		this.options = options;
	}

	/** Load ssh2 and the existing host key. False when ssh2 cannot load. */
	async init(): Promise<boolean> {
		try {
			this.ssh2 = await (this.options.loadSsh2 ?? (() => import("ssh2")))();
		} catch (error) {
			this.unavailable = true;
			log.warn("SFTP unavailable: the ssh2 module failed to load", error);
			return false;
		}
		const existing = await loadHostKey(this.ssh2, this.options.keyDir);
		this.fingerprint = existing?.fingerprint ?? null;
		this.hostKey = existing;
		return true;
	}

	get available(): boolean {
		return this.ssh2 !== null && !this.unavailable;
	}

	/** Authenticated sessions. */
	get sessions(): number {
		let count = 0;
		for (const conn of this.connections) {
			if (conn.session) {
				count += 1;
			}
		}
		return count;
	}

	/** Accepted sockets that have not authenticated yet. */
	get pendingConnections(): number {
		return this.pending.size;
	}

	status(): SftpStatus {
		return {
			hostKeyFingerprint: this.fingerprint,
			listening: this.listeningPort !== null,
			port: this.listeningPort ?? this.configuredPort,
			sessions: this.sessions,
		};
	}

	/**
	 * Start, stop or move the listener for `runtime` (absent = disabled).
	 * It only listens while the control plane can authenticate logins.
	 */
	apply(runtime: SftpRuntime | undefined): Promise<void> {
		return this.lock.run(async () => {
			const port = runtime?.port ?? SFTP_PORT;
			this.configuredPort = port;
			const wanted =
				(runtime?.enabled ?? false) &&
				this.available &&
				this.options.canAuthenticate();
			if (
				this.listeningPort !== null &&
				(!wanted || this.listeningPort !== port)
			) {
				await this.stopListening();
			}
			if (wanted && this.listeningPort === null) {
				await this.startListening(port);
			}
			this.options.onChange?.();
		});
	}

	/** Close the sessions of `userIds` (every session when omitted). */
	revoke(userIds?: readonly string[]): number {
		let closed = 0;
		for (const conn of this.connections) {
			if (conn.session && (!userIds || userIds.includes(conn.session.userId))) {
				closed += 1;
				this.drop(conn);
			}
		}
		if (closed > 0) {
			log.info("revoked SFTP sessions", { closed });
		}
		return closed;
	}

	/** Stop listening and close every connection. */
	close(): Promise<void> {
		return this.lock.run(() => this.stopListening());
	}

	private async startListening(port: number): Promise<void> {
		const { ssh2 } = this;
		if (!ssh2) {
			return;
		}
		this.hostKey ??= await ensureHostKey(ssh2, this.options.keyDir);
		this.fingerprint = this.hostKey.fingerprint;
		const ssh = new ssh2.Server(
			{ hostKeys: [this.hostKey.privateKey], ident: "AlchemySFTP" },
			(client, info) => this.onConnection(client, info)
		);
		// Our own TCP listener: ssh2 only reports a connection once the client
		// sent its ident, so limits applied there miss idle sockets.
		const server = createServer((socket) => this.onSocket(ssh, socket));
		// Dual-stack by default; IPv4 only where the host has no IPv6.
		const hosts = this.options.host ? [this.options.host] : ["::", "0.0.0.0"];
		let ok = false;
		for (const host of hosts) {
			ok = await listenOn(server, port, host);
			if (ok) {
				break;
			}
		}
		if (!ok) {
			log.error("SFTP listener failed", { hosts, port });
			server.close();
			return;
		}
		server.on("error", (error: Error) =>
			log.warn("SFTP listener error", error)
		);
		this.server = server;
		this.listeningPort = port;
		log.info("SFTP listening", { fingerprint: this.fingerprint, port });
	}

	private async stopListening(): Promise<void> {
		const { server } = this;
		this.server = null;
		this.listeningPort = null;
		for (const conn of this.connections) {
			this.drop(conn);
		}
		for (const socket of [...this.pending.keys(), ...this.sockets.values()]) {
			socket.destroy();
		}
		if (server) {
			await new Promise<void>((resolve) => {
				server.close(() => resolve());
			});
			log.info("SFTP stopped");
		}
	}

	private drop(conn: Conn): void {
		hardClose(conn.client, conn.socket);
		this.cleanup(conn);
	}

	private release(socket: Socket): void {
		const entry = this.pending.get(socket);
		if (entry) {
			clearTimeout(entry.timer);
			this.pending.delete(socket);
		}
	}

	private onSocket(ssh: Server, socket: Socket): void {
		const address = socket.remoteAddress;
		if (!address) {
			socket.destroy();
			return;
		}
		const ipKey = ipRateKey(address);
		let fromIp = 0;
		for (const entry of this.pending.values()) {
			if (entry.ipKey === ipKey) {
				fromIp += 1;
			}
		}
		if (
			this.pending.size >= SFTP_MAX_PENDING_CONNECTIONS ||
			fromIp >= SFTP_MAX_PENDING_PER_IP ||
			this.ipLimiter.blocked(ipKey)
		) {
			socket.destroy();
			return;
		}
		const peer = peerKey(address, socket.remotePort);
		this.pending.set(socket, {
			ipKey,
			timer: setTimeout(() => socket.destroy(), SFTP_AUTH_TIMEOUT_MS),
		});
		this.sockets.set(peer, socket);
		socket.once("close", () => {
			this.release(socket);
			if (this.sockets.get(peer) === socket) {
				this.sockets.delete(peer);
			}
		});
		// ssh2's types pin an older @types/node Socket; same runtime class.
		ssh.injectSocket(
			socket as unknown as Parameters<Server["injectSocket"]>[0]
		);
	}

	private cleanup(conn: Conn): void {
		if (!this.connections.delete(conn)) {
			return;
		}
		this.release(conn.socket);
		if (conn.session) {
			clearTimeout(conn.session.expires);
		}
		conn.helper?.then(
			(helper) => helper.close(),
			() => undefined
		);
		this.options.onChange?.();
	}

	private onConnection(client: Connection, info: ClientInfo): void {
		const socket = this.sockets.get(peerKey(info.ip, info.port));
		if (!socket) {
			client.on("error", () => undefined);
			client.end();
			return;
		}
		const ip = normalizeIp(info.ip);
		const conn: Conn = {
			attempts: 0,
			client,
			helper: null,
			ip,
			ipKey: ipRateKey(ip),
			session: null,
			socket,
		};
		this.connections.add(conn);
		client.on("authentication", (ctx) => {
			this.onAuthentication(conn, ctx).catch((error) => {
				log.warn("SFTP authentication failed", error);
				safeReject(ctx);
			});
		});
		client.on("ready", () => {
			client.on("session", (accept) => {
				const session = accept();
				session.on("sftp", (acceptSftp) => {
					this.serveSftp(conn, acceptSftp());
				});
			});
		});
		client.on("error", (error) => log.debug("SFTP connection error", error));
		client.on("close", () => this.cleanup(conn));
	}

	private async onAuthentication(conn: Conn, ctx: AuthContext): Promise<void> {
		if (ctx.method !== "password") {
			ctx.reject(["password"]);
			return;
		}
		conn.attempts += 1;
		const key = `${ctx.username}\u0000${conn.ip}`;
		if (this.ipLimiter.blocked(conn.ipKey)) {
			ctx.reject(["password"]);
			return;
		}
		// Malformed usernames never reach the control plane (and its
		// per-server bucket), but count against the client address.
		if (
			ctx.username.length > MAX_USERNAME_CHARS ||
			!parseSftpUsername(ctx.username)
		) {
			this.ipLimiter.fail(conn.ipKey);
			ctx.reject(["password"]);
			return;
		}
		const refuse =
			conn.attempts > SFTP_MAX_AUTH_ATTEMPTS ||
			ctx.password.length === 0 ||
			this.limiter.blocked(key) ||
			!this.options.canAuthenticate() ||
			this.sessions >= (this.options.maxSessions ?? SFTP_MAX_SESSIONS);
		if (refuse) {
			ctx.reject(["password"]);
			return;
		}
		let result: SftpAuthResult;
		try {
			result = await this.options.authenticate({
				password: ctx.password.slice(0, MAX_PASSWORD_CHARS),
				remoteIp: conn.ip.slice(0, 64),
				username: ctx.username,
			});
		} catch (error) {
			// Control plane unreachable: refuse without counting a failure.
			log.warn("SFTP login could not be verified", error);
			ctx.reject(["password"]);
			return;
		}
		if (!result.ok) {
			// Every refusal (rate_limited included) counts against the address.
			this.limiter.fail(key);
			this.ipLimiter.fail(conn.ipKey);
			log.info("SFTP login refused", { ip: conn.ip, reason: result.reason });
			ctx.reject(["password"]);
			return;
		}
		if (
			!this.connections.has(conn) ||
			this.sessions >= (this.options.maxSessions ?? SFTP_MAX_SESSIONS)
		) {
			ctx.reject(["password"]);
			return;
		}
		const lifetime = Math.min(
			result.maxSessionSeconds,
			SFTP_SESSION_MAX_SECONDS
		);
		conn.session = {
			expires: setTimeout(() => this.drop(conn), lifetime * 1000),
			userId: result.userId,
			write: result.permissions.write,
		};
		// Authenticated: no longer counts against the pending caps.
		this.release(conn.socket);
		ctx.accept();
		log.info("SFTP session opened", {
			ip: conn.ip,
			userId: result.userId,
			write: result.permissions.write,
		});
		this.options.onChange?.();
	}

	private helperFor(conn: Conn): Promise<SftpFsHelper> {
		conn.helper ??= SftpFsHelper.start({
			owner: this.options.owner(),
			root: this.options.dataDir,
			write: conn.session?.write ?? false,
		});
		return conn.helper;
	}

	private serveSftp(conn: Conn, sftp: SFTPWrapper): void {
		const { session } = conn;
		if (!session) {
			sftp.end();
			return;
		}
		serveSftpRequests(
			sftp,
			session,
			() => this.helperFor(conn),
			() => this.options.diskFull()
		);
	}
}
