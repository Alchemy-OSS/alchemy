import type { AccountDeletionStatusDto } from "@alchemy/shared/account-deletion";
import {
	type AccountDto,
	type CatalogFeatures,
	type CheckoutResponse,
	type GameServerDto,
	hasStaticIp,
	type PowerAction,
	type ServerStatus,
} from "@alchemy/shared/api";
import type {
	JoinWaitlistInput,
	JoinWaitlistResponse,
} from "@alchemy/shared/availability";
import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";
import { installCatalogPrices } from "@alchemy/shared/catalog-prices";
import {
	clientApiError,
	HTTP_ERROR_CODE,
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";
import { GAMES } from "@alchemy/shared/games";
import {
	followLongTask,
	type LongTask,
	longTasksPath,
	startedLongTask,
} from "@alchemy/shared/long-tasks";
import {
	hasPermission,
	type Permission,
	serverAccess,
} from "@alchemy/shared/permissions";
import type {
	PlayerActionInput,
	PlayerActionResponse,
	PlayersSnapshot,
} from "@alchemy/shared/players";
import type { PowerState, Stats } from "@alchemy/shared/protocol";
import { Platform } from "react-native";

import { authClient } from "@/lib/auth-client";
import { downloadTarget } from "@/lib/backups";
import { cookieHeaders } from "@/lib/session-cookie";
import {
	capabilityHeaders,
	wakerServes,
	withCapabilitiesQuery,
} from "@/lib/v5";

import { ENV } from "../src/env";

const TRAILING_SLASHES = /\/+$/;
const HTTP_SCHEME = /^http/;

/** Error thrown for non-2xx API responses, carrying the `ApiError` code. */
export class ApiRequestError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(
		message: string,
		options: { cause?: unknown; code: string; status: number }
	) {
		super(message, { cause: options.cause });
		this.name = "ApiRequestError";
		this.code = options.code;
		this.status = options.status;
	}
}

export function getServerUrl(): string {
	const url = ENV.EXPO_PUBLIC_SERVER_URL;
	if (!url) {
		throw new Error("EXPO_PUBLIC_SERVER_URL is not configured");
	}
	return url.replace(TRAILING_SLASHES, "");
}

/**
 * Headers that authenticate a request as the signed-in user. On native the
 * Better Auth Expo plugin keeps the session cookie in SecureStore and we send
 * it explicitly (none when the store can't be read); on web the browser
 * attaches it (`credentials: "include"`).
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
	if (Platform.OS === "web") {
		return {};
	}
	return await cookieHeaders(() => authClient.getCookie());
}

/**
 * Raw authenticated request (v5: with the `plans-v5` capability header);
 * throws `ApiRequestError` for network errors and non-2xx responses.
 * Returns the response body as text.
 */
async function apiRequest(
	path: string,
	init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<string> {
	const headers: Record<string, string> = {
		Accept: "application/json",
		...capabilityHeaders(),
		...(await getAuthHeaders()),
	};
	let body: string | undefined;
	if (init.body !== undefined) {
		headers["Content-Type"] = "application/json";
		body = JSON.stringify(init.body);
	}
	let response: Response;
	try {
		response = await fetch(`${getServerUrl()}${path}`, {
			body,
			credentials: "include",
			headers,
			method: init.method ?? "GET",
			signal: init.signal,
		});
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") {
			throw error;
		}
		throw new ApiRequestError(NETWORK_ERROR_TEXT, {
			cause: error,
			code: NETWORK_ERROR_CODE,
			status: 0,
		});
	}
	const text = await response.text();
	if (!response.ok) {
		throw apiErrorFrom(response.status, text);
	}
	return response.status === 202
		? await longTaskAnswer(response.status, text, init.signal)
		: text;
}

/** Answers that no later reading can change: signed out, no access, gone. */
const FINAL_STATUSES = new Set([401, 403, 404]);

/**
 * The end of work the API goes on with after a `202` (#150): what the
 * request would have answered. Any other `202` answers with its own text.
 */
async function longTaskAnswer(
	status: number,
	text: string,
	signal?: AbortSignal
): Promise<string> {
	const task = startedLongTask(status, parseJson(text));
	if (!task) {
		return text;
	}
	const answer = await followLongTask({
		isFinal: (error) =>
			error instanceof ApiRequestError && FINAL_STATUSES.has(error.status),
		read: async () =>
			JSON.parse(
				await apiRequest(`/api${longTasksPath(task.serverId, task.id)}`)
			) as { tasks: LongTask[] },
		signal,
		taskId: task.id,
	});
	if (answer.status >= 400) {
		throw apiErrorFrom(answer.status, answer.body);
	}
	return answer.body;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/** The `ApiRequestError` for a non-2xx response with body `text`. */
export function apiErrorFrom(status: number, text: string): ApiRequestError {
	const error = clientApiError(text);
	if (error.code === HTTP_ERROR_CODE && status === 401) {
		return new ApiRequestError(
			"Your session has expired. Please sign in again.",
			{ code: "unauthorized", status }
		);
	}
	return new ApiRequestError(error.message, { code: error.code, status });
}

/**
 * Resolve an authenticated redirect (the backup download 302) to its
 * target without reading the body: the request is aborted as soon as the
 * headers of the final response arrive, so a large archive is never
 * fetched into memory. On web the browser sends the session cookie on a
 * top-level navigation, so the API URL itself is returned.
 */
export async function resolveRedirect(path: string): Promise<string> {
	const requestUrl = `${getServerUrl()}${path}`;
	if (Platform.OS === "web") {
		return requestUrl;
	}
	const headers = {
		Accept: "application/json",
		...capabilityHeaders(),
		...(await getAuthHeaders()),
	};
	return await new Promise<string>((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("GET", requestUrl);
		for (const [name, value] of Object.entries(headers)) {
			xhr.setRequestHeader(name, value);
		}
		xhr.onreadystatechange = () => {
			if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED) {
				const target = downloadTarget(requestUrl, xhr.status, xhr.responseURL);
				if (target) {
					xhr.onreadystatechange = null;
					xhr.abort();
					resolve(target);
				}
				return;
			}
			if (xhr.readyState !== XMLHttpRequest.DONE) {
				return;
			}
			if (xhr.status === 0) {
				reject(
					new ApiRequestError(NETWORK_ERROR_TEXT, {
						code: NETWORK_ERROR_CODE,
						status: 0,
					})
				);
				return;
			}
			const target = downloadTarget(requestUrl, xhr.status, xhr.responseURL);
			if (target) {
				resolve(target);
				return;
			}
			reject(
				xhr.status >= 200 && xhr.status < 300
					? new ApiRequestError("The download link is unavailable.", {
							code: "http_error",
							status: xhr.status,
						})
					: apiErrorFrom(xhr.status, xhr.responseText)
			);
		};
		xhr.send();
	});
}

export async function apiFetch<T>(
	path: string,
	init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
	const text = await apiRequest(path, init);
	if (!text) {
		return null as T;
	}
	try {
		return JSON.parse(text) as T;
	} catch {
		return null as T;
	}
}

export function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	return "Something went wrong";
}

function backupPath(id: string, backupId: string): string {
	return `/api/servers/${encodeURIComponent(id)}/backups/${encodeURIComponent(backupId)}`;
}

export const api = {
	/** v5 B6: accept the current terms version (`POST /api/account/consent`). */
	acceptTerms: (version: string) =>
		apiFetch<AccountDto>("/api/account/consent", {
			body: { version },
			method: "POST",
		}),
	/** v4 F2: copy a local backup offsite (`BackupRecordDto`). */
	backupOffsite: (id: string, backupId: string) =>
		apiFetch<BackupRecordDto>(`${backupPath(id, backupId)}/offsite`, {
			method: "POST",
		}),
	/** v5 H7: cancel a scheduled deletion during the grace period. */
	cancelAccountDeletion: () =>
		apiFetch<unknown>("/api/account/deletion", { method: "DELETE" }),
	/** Reopen (or refresh) the Polar checkout of a server awaiting payment (owner only). */
	checkout: (id: string) =>
		apiFetch<CheckoutResponse>(
			`/api/servers/${encodeURIComponent(id)}/checkout`,
			{ method: "POST" }
		),
	/** Take a backup now; v4 answers `BackupRecordDto`, v3 an agent `Backup`. */
	createBackup: (id: string, name: string) =>
		apiFetch<unknown>(`/api/servers/${encodeURIComponent(id)}/backups`, {
			body: { name },
			method: "POST",
		}),
	/** Delete a backup; `all` removes the local and offsite copies. */
	deleteBackup: (id: string, backupId: string) =>
		apiFetch<{ ok: true }>(`${backupPath(id, backupId)}?scope=all`, {
			method: "DELETE",
		}),
	/** Presigned URL of an offsite copy (the download route answers 302). */
	downloadBackupUrl: (id: string, backupId: string) =>
		resolveRedirect(`${backupPath(id, backupId)}/download`),
	/**
	 * v5 H7: the account as JSON (`GET /api/account/export`), returned as
	 * text so it can be shared as-is.
	 */
	exportAccount: () => apiRequest("/api/account/export"),
	/** `GET /api/account` (v4); v5 adds optional `consent` and `deletion`. */
	getAccount: (signal?: AbortSignal) =>
		apiFetch<unknown>("/api/account", { signal }),
	/** v5 H7: `AccountDeletionStatusDto`, or 404 on pre-v5 APIs. */
	getAccountDeletion: (signal?: AbortSignal) =>
		apiFetch<unknown>("/api/account/deletion", { signal }),
	/**
	 * Backups (v4 `BackupsResponse`, v3 `{ backups: Backup[] }`); parse with
	 * `parseBackups`.
	 */
	getBackups: (id: string, signal?: AbortSignal) =>
		apiFetch<unknown>(`/api/servers/${encodeURIComponent(id)}/backups`, {
			signal,
		}),
	/**
	 * Public catalog; the app reads `wakerLocations` (F1), `billingMode`
	 * (v3 U1), `features.offsiteBackups` (v4, absent = off), and
	 * `features.signupsPaused` with `openLocations` (the paused sign-up
	 * waitlist). Loading it
	 * installs the live price book and sale pauses into the shared plan and
	 * add-on tables (an older API leaves the built-in prices).
	 */
	getCatalog: async (signal?: AbortSignal) => {
		const catalog = await apiFetch<{
			billingMode?: "subscription" | "usage" | "free";
			features?: Partial<CatalogFeatures>;
			openLocations?: string[];
			wakerLocations?: string[];
		} | null>("/api/catalog", {
			signal,
		});
		installCatalogPrices(catalog);
		return catalog;
	},
	/**
	 * Provisioning jobs (v3 H7/H8): `JobSummaryDto[]` on v3 APIs, the full
	 * pre-v3 DTO on older ones. Parse with `parseJobRows`, which drops logs.
	 */
	getJobs: (id: string, signal?: AbortSignal) =>
		apiFetch<unknown>(`/api/servers/${encodeURIComponent(id)}/jobs`, {
			signal,
		}),
	getPlayers: (id: string, signal?: AbortSignal) =>
		apiFetch<PlayersSnapshot>(
			`/api/servers/${encodeURIComponent(id)}/players`,
			{ signal }
		),
	getServer: (id: string, signal?: AbortSignal) =>
		apiFetch<GameServerDto>(`/api/servers/${encodeURIComponent(id)}`, {
			signal,
		}),
	getStats: (id: string) =>
		apiFetch<{ state: PowerState | null; stats: Stats | null }>(
			`/api/servers/${encodeURIComponent(id)}/stats`
		),
	hibernate: (id: string) =>
		apiFetch<GameServerDto>(
			`/api/servers/${encodeURIComponent(id)}/hibernate`,
			{ method: "POST" }
		),
	/**
	 * `POST /api/waitlist` (public): `{ ok: true }` whether or not the email
	 * was already listed. Used while sign-ups are paused.
	 */
	joinWaitlist: (input: JoinWaitlistInput) =>
		apiFetch<JoinWaitlistResponse>("/api/waitlist", {
			body: input,
			method: "POST",
		}),
	listServers: (signal?: AbortSignal) =>
		apiFetch<{ servers: GameServerDto[] }>("/api/servers", { signal }),
	playerAction: (id: string, input: PlayerActionInput) =>
		apiFetch<PlayerActionResponse>(
			`/api/servers/${encodeURIComponent(id)}/players/action`,
			{ body: input, method: "POST" }
		),
	power: (id: string, action: PowerAction) =>
		apiFetch<{ ok: true }>(`/api/servers/${encodeURIComponent(id)}/power`, {
			body: { action },
			method: "POST",
		}),
	/** v5 H7: schedule deletion; `confirmEmail` must equal the account email. */
	requestAccountDeletion: (confirmEmail: string) =>
		apiFetch<AccountDeletionStatusDto>("/api/account/deletion", {
			body: { confirmEmail },
			method: "POST",
		}),
	/** Restore a backup (a remote-only one is fetched to the VM first). */
	restoreBackup: (id: string, backupId: string) =>
		apiFetch<{ ok: true }>(`${backupPath(id, backupId)}/restore`, {
			method: "POST",
		}),
	sendCommand: (id: string, command: string) =>
		apiFetch<{ ok: true }>(`/api/servers/${encodeURIComponent(id)}/command`, {
			body: { command },
			method: "POST",
		}),
	wake: (id: string) =>
		apiFetch<GameServerDto>(`/api/servers/${encodeURIComponent(id)}/wake`, {
			method: "POST",
		}),
};

/**
 * `ws(s)://…/api/servers/:id/ws?caps=plans-v5` for the configured API
 * origin (v5: the capability lets the server send new plan ids).
 */
export function serverSocketUrl(id: string): string {
	return withCapabilitiesQuery(
		`${getServerUrl().replace(HTTP_SCHEME, "ws")}/api/servers/${encodeURIComponent(id)}/ws`
	);
}

/** Statuses in which the VM is up and the agent can take power actions. */
export function canControlPower(status: ServerStatus): boolean {
	return status === "active";
}

export function canHibernate(server: GameServerDto): boolean {
	return server.status === "active" || server.status === "unreachable";
}

export function canWake(server: GameServerDto): boolean {
	return server.status === "hibernated";
}

/**
 * Whether the signed-in user holds `permission` on `server` (F5). Owners hold
 * everything; DTOs from pre-v2 APIs count as owned. This only hides UI — the
 * API enforces the same permissions on every route.
 */
export function can(server: GameServerDto, permission: Permission): boolean {
	return hasPermission(serverAccess(server), permission);
}

/** Server shared with the user by its owner (the user is a member). */
export function isShared(server: GameServerDto): boolean {
	return serverAccess(server).role === "member";
}

/**
 * Whether auto-wake can work for `server`: it is enabled, the server has a
 * static IP (v5 B2: wake-on-connect moves the Floating IP to the waker) and
 * the platform runs a waker for the server's location or network zone
 * (`wakerLocations` from `GET /api/catalog`). Games without wake-on-connect
 * never wake by joining. An unknown list (catalog not
 * loaded or unreachable) counts as no waker, so the app never promises a
 * wake that cannot happen.
 */
export function autoWakeAvailable(
	server: GameServerDto,
	wakerLocations: readonly string[] | undefined
): boolean {
	return (
		GAMES[server.gameId].wakeOnConnect &&
		server.autoWake?.enabled === true &&
		hasStaticIp(server) &&
		wakerServes(server.location, wakerLocations)
	);
}

/**
 * Hibernated server that wakes when a player tries to join (F1). A free
 * trial with no hours left never wakes (v4 F10: the waker refuses it).
 */
export function wakesOnConnect(
	server: GameServerDto,
	wakerLocations: readonly string[] | undefined
): boolean {
	const trialExhausted = (server.trial?.freeHoursRemaining ?? 1) <= 0;
	return (
		server.status === "hibernated" &&
		!trialExhausted &&
		autoWakeAvailable(server, wakerLocations)
	);
}
