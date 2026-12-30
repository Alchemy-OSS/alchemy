import {
	AlchemyError,
	ApiError,
	ConnectionError,
	TimeoutError,
} from "../errors";
import { LiveConnection, type LiveHandlers } from "../live";
import { sleep } from "../sleep";
import type {
	GameServer,
	PlanId,
	PowerAction,
	RequestOptions,
	Schemas,
	ServerStatus,
} from "../types";
import { type Body, type Query, Resource } from "./base";

export interface WaitOptions {
	/** Time between checks. Default 3 seconds. */
	intervalMs?: number;
	signal?: AbortSignal;
	/** Give up after this long. Default 10 minutes. */
	timeoutMs?: number;
}

const WAIT_INTERVAL_MS = 3000;
const WAIT_TIMEOUT_MS = 10 * 60_000;
/** Statuses a server does not leave on its own. */
const FINAL_STATUSES: readonly ServerStatus[] = ["deleted", "error"];

/** The API was out of reach or busy: a later check can still answer. */
function mayPass(error: unknown): boolean {
	return error instanceof ApiError
		? error.status >= 500 || error.status === 429
		: error instanceof ConnectionError || error instanceof TimeoutError;
}

function stillWaiting(server: GameServer): TimeoutError {
	const game = server.powerState ? ` (game ${server.powerState})` : "";
	return new TimeoutError(
		`Server ${server.id} is still ${server.status}${game} after waiting`
	);
}

export class Servers extends Resource {
	/** Servers you own and servers shared with you, newest first. */
	async list(options?: RequestOptions): Promise<GameServer[]> {
		const { servers } = await this.http.request("get", "/api/servers", options);
		return servers;
	}

	get(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}", {
			...options,
			params: { id },
		});
	}

	/**
	 * Create a server. Needs an owner key scoped to all servers. With billing
	 * on, the answer carries a `checkoutUrl` that a person must pay before the
	 * server is provisioned; it is null when the server was queued directly.
	 *
	 * When no answer came, the server may exist all the same. To repeat the call
	 * without a second server, send the same `Idempotency-Key` both times:
	 *
	 * ```ts
	 * const headers = { "Idempotency-Key": crypto.randomUUID() };
	 * await client.servers.create(input, { headers });
	 * ```
	 */
	create(body: Schemas["CreateServerInput"], options?: RequestOptions) {
		return this.http.request("post", "/api/servers", { ...options, body });
	}

	/** Change the name, variables, ports, auto-sleep and other settings. */
	update(
		id: string,
		body: Schemas["UpdateServerInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}", {
			...options,
			body,
			params: { id },
		});
	}

	/** Delete a server and its data. Needs an owner key with `delete`. */
	delete(id: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}", {
			...options,
			params: { id },
		});
	}

	/** Start, stop, restart or kill the game process. */
	power(id: string, action: PowerAction, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/power", {
			...options,
			body: { action },
			params: { id },
		});
	}

	start(id: string, options?: RequestOptions) {
		return this.power(id, "start", options);
	}

	stop(id: string, options?: RequestOptions) {
		return this.power(id, "stop", options);
	}

	restart(id: string, options?: RequestOptions) {
		return this.power(id, "restart", options);
	}

	/** Put the server to sleep: the machine is removed, the data is kept. */
	hibernate(id: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/hibernate", {
			...options,
			params: { id },
		});
	}

	/** Wake a sleeping server. Follow with {@link waitFor} `"active"`. */
	wake(id: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/wake", {
			...options,
			params: { id },
		});
	}

	/** Replace the machine and keep the data (also updates the agent). */
	redeploy(id: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/redeploy", {
			...options,
			params: { id },
		});
	}

	reinstall(
		id: string,
		body: Body<"/api/servers/{id}/reinstall"> = {},
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/reinstall", {
			...options,
			body,
			params: { id },
		});
	}

	acceptEula(id: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/eula", {
			...options,
			body: { accept: true },
			params: { id },
		});
	}

	/**
	 * Move the server to another plan (more or less memory and CPU). Needs an
	 * owner key with `billing`. A running server restarts on the new machine;
	 * `apply` in the answer says how the change is carried out.
	 */
	changePlan(id: string, planId: PlanId, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/plan", {
			...options,
			body: { planId },
			params: { id },
		});
	}

	/** A fresh checkout link for a server that is waiting for its payment. */
	checkout(id: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/checkout", {
			...options,
			params: { id },
		});
	}

	/**
	 * Turn a paid add-on on, for example `"static-ip"`, and pay for it with
	 * the server. Needs a key with `settings` and `billing`. A server billed
	 * by subscription answers 402 with the code `checkout_required` and a
	 * `checkoutUrl` that a person must pay first; the add-on then turns on
	 * by itself. The answer is the updated server.
	 */
	enableAddon(id: string, addonId: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/addons/{addonId}", {
			...options,
			params: { addonId, id },
		});
	}

	/**
	 * Turn an add-on off and stop paying for it. Needs a key with `settings`
	 * and `billing`. The answer is the updated server.
	 */
	disableAddon(id: string, addonId: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/addons/{addonId}", {
			...options,
			params: { addonId, id },
		});
	}

	/** Run a console command, for example `say Restart in 5 minutes`. */
	command(id: string, command: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/command", {
			...options,
			body: { command },
			params: { id },
		});
	}

	/** The newest console lines. */
	async console(
		id: string,
		query: Query<"/api/servers/{id}/console"> = {},
		options?: RequestOptions
	): Promise<string[]> {
		const { lines } = await this.http.request(
			"get",
			"/api/servers/{id}/console",
			{ ...options, params: { id }, query }
		);
		return lines;
	}

	/** Power state and the latest CPU, memory, disk and player numbers. */
	stats(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/stats", {
			...options,
			params: { id },
		});
	}

	/** Metrics history (CPU, memory, players) with insights. */
	metrics(
		id: string,
		query: Query<"/api/servers/{id}/metrics"> = {},
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/metrics", {
			...options,
			params: { id },
			query,
		});
	}

	crashes(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/crashes", {
			...options,
			params: { id },
		});
	}

	/** What happens when the game stops answering: `off`, `notify` or `restart`. */
	unresponsive(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/unresponsive", {
			...options,
			params: { id },
		});
	}

	setUnresponsive(
		id: string,
		body: Schemas["UnresponsiveSettingsInput"],
		options?: RequestOptions
	) {
		return this.http.request("put", "/api/servers/{id}/unresponsive", {
			...options,
			body,
			params: { id },
		});
	}

	async activity(
		id: string,
		query: Query<"/api/servers/{id}/activity"> = {},
		options?: RequestOptions
	) {
		const { activity } = await this.http.request(
			"get",
			"/api/servers/{id}/activity",
			{ ...options, params: { id }, query }
		);
		return activity;
	}

	/** Provisioning jobs (deploy, wake, hibernate, redeploy), newest first. */
	jobs(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/jobs", {
			...options,
			params: { id },
		});
	}

	job(id: string, jobId: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/jobs/{jobId}", {
			...options,
			params: { id, jobId },
		});
	}

	version(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/version", {
			...options,
			params: { id },
		});
	}

	changeVersion(
		id: string,
		body: Schemas["ChangeVersionInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/version", {
			...options,
			body,
			params: { id },
		});
	}

	/** Connection details for SFTP clients. */
	sftp(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/sftp", {
			...options,
			params: { id },
		});
	}

	/**
	 * Poll until the server reaches a status, or until `until` returns true.
	 * Rejects with a {@link TimeoutError} after `timeoutMs`, and at once when
	 * the server ends in `error` or `deleted` instead. A check that fails
	 * because the API cannot be reached is tried again until then.
	 *
	 * `active` means the machine is up; the game can still be starting. To wait
	 * until players can join, ask for the game's own state:
	 *
	 * ```ts
	 * await client.servers.wake(id);
	 * await client.servers.waitFor(id, (s) => s.powerState === "running");
	 * ```
	 */
	async waitFor(
		id: string,
		until:
			| ServerStatus
			| readonly ServerStatus[]
			| ((s: GameServer) => boolean),
		options: WaitOptions = {}
	): Promise<GameServer> {
		const wanted = typeof until === "string" ? [until] : until;
		const done =
			typeof wanted === "function"
				? wanted
				: (server: GameServer) => wanted.includes(server.status);
		const deadline = Date.now() + (options.timeoutMs ?? WAIT_TIMEOUT_MS);
		for (;;) {
			const server = await this.#check(id, deadline, options.signal);
			if (server) {
				if (done(server)) {
					return server;
				}
				if (FINAL_STATUSES.includes(server.status)) {
					throw new AlchemyError(
						`Server ${id} is ${server.status}: ${server.statusMessage ?? "no details"}`
					);
				}
				if (Date.now() >= deadline) {
					throw stillWaiting(server);
				}
			}
			await sleep(options.intervalMs ?? WAIT_INTERVAL_MS, options.signal);
		}
	}

	/** One look of `waitFor`; null when a later one can still answer. */
	async #check(
		id: string,
		deadline: number,
		signal?: AbortSignal
	): Promise<GameServer | null> {
		try {
			return await this.get(id, { signal });
		} catch (error) {
			if (signal?.aborted || !mayPass(error) || Date.now() >= deadline) {
				throw error;
			}
			return null;
		}
	}

	/**
	 * Open the live connection of a server: console lines, stats, power and
	 * status changes as they happen. Reconnects on its own.
	 *
	 * ```ts
	 * const live = client.servers.connect(id, {
	 *   console: ({ lines }) => console.log(lines.join("\n")),
	 *   stats: ({ stats }) => console.log(stats.players?.online),
	 * });
	 * live.command("list");
	 * ```
	 */
	connect(id: string, handlers: LiveHandlers = {}): LiveConnection {
		return new LiveConnection(this.http, id, handlers);
	}
}
