import { AlchemyError, TimeoutError } from "./errors";
import type { HttpClient } from "./http";
import { LiveConnection, type LiveHandlers } from "./live";
import type {
	ApiPath,
	BodyOf,
	GameServer,
	Operation,
	PlanId,
	PowerAction,
	QueryOf,
	RequestOptions,
	ResponseOf,
	Schemas,
	ServerStatus,
} from "./types";

type Body<P extends ApiPath> = BodyOf<Operation<P, "post">>;
type Query<P extends ApiPath> = QueryOf<Operation<P, "get">>;

/** A file to upload: its name on the server and its content. */
export interface UploadFile {
	data: Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | string;
	name: string;
}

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

class Resource {
	protected readonly http: HttpClient;

	constructor(http: HttpClient) {
		this.http = http;
	}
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
	 * the server ends in `error` or `deleted` instead.
	 *
	 * ```ts
	 * await client.servers.wake(id);
	 * const server = await client.servers.waitFor(id, "active");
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
			const server = await this.get(id, { signal: options.signal });
			if (done(server)) {
				return server;
			}
			if (FINAL_STATUSES.includes(server.status)) {
				throw new AlchemyError(
					`Server ${id} is ${server.status}: ${server.statusMessage ?? "no details"}`
				);
			}
			if (Date.now() >= deadline) {
				throw new TimeoutError(
					`Server ${id} is still ${server.status} after waiting`
				);
			}
			await new Promise((resolve) =>
				setTimeout(resolve, options.intervalMs ?? WAIT_INTERVAL_MS)
			);
			options.signal?.throwIfAborted();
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

export class Files extends Resource {
	/** Entries of a directory; `""` is the server's data root. */
	list(id: string, path = "", options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/files", {
			...options,
			params: { id },
			query: { path },
		});
	}

	/** The content of a text file. */
	async read(id: string, path: string, options?: RequestOptions) {
		const { content } = await this.http.request(
			"get",
			"/api/servers/{id}/files/content",
			{ ...options, params: { id }, query: { path } }
		);
		return content;
	}

	write(id: string, path: string, content: string, options?: RequestOptions) {
		return this.http.request("put", "/api/servers/{id}/files/content", {
			...options,
			body: { content, path },
			params: { id },
		});
	}

	mkdir(id: string, path: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/mkdir", {
			...options,
			body: { path },
			params: { id },
		});
	}

	rename(id: string, from: string, to: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/rename", {
			...options,
			body: { from, to },
			params: { id },
		});
	}

	copy(id: string, from: string, to: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/copy", {
			...options,
			body: { from, to },
			params: { id },
		});
	}

	delete(id: string, paths: string[], options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/delete", {
			...options,
			body: { paths },
			params: { id },
		});
	}

	chmod(id: string, path: string, mode: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/chmod", {
			...options,
			body: { mode, path },
			params: { id },
		});
	}

	compress(
		id: string,
		body: Body<"/api/servers/{id}/files/compress">,
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/files/compress", {
			...options,
			body,
			params: { id },
		});
	}

	extract(
		id: string,
		body: Body<"/api/servers/{id}/files/extract">,
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/files/extract", {
			...options,
			body,
			params: { id },
		});
	}

	/** Make the server download a URL into `path`. */
	pull(id: string, url: string, path: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/pull", {
			...options,
			body: { path, url },
			params: { id },
		});
	}

	search(
		id: string,
		query: Query<"/api/servers/{id}/files/search">,
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/files/search", {
			...options,
			params: { id },
			query,
		});
	}

	/** Upload files into the directory `path`. */
	async upload(
		id: string,
		path: string,
		files: UploadFile[],
		options?: RequestOptions
	) {
		const form = new FormData();
		for (const file of files) {
			const blob =
				file.data instanceof Blob ? file.data : new Blob([file.data]);
			form.append("files", blob, file.name);
		}
		const response = await this.http.send(
			"post",
			"/api/servers/{id}/files/upload",
			{ ...options, params: { id }, query: { path }, rawBody: form }
		);
		return (await response.json()) as ResponseOf<
			Operation<"/api/servers/{id}/files/upload", "post">
		>;
	}

	/** Download a file. The answer's `body` is a stream; `.bytes()` reads it all. */
	download(id: string, path: string, options?: RequestOptions) {
		return this.http.send("get", "/api/servers/{id}/files/download", {
			...options,
			params: { id },
			query: { path },
		});
	}
}

export class Backups extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/backups", {
			...options,
			params: { id },
		});
	}

	create(
		id: string,
		body: Schemas["CreateBackupInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/backups", {
			...options,
			body,
			params: { id },
		});
	}

	restore(id: string, backupId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/backups/{backupId}/restore",
			{ ...options, params: { backupId, id } }
		);
	}

	copyOffsite(id: string, backupId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/backups/{backupId}/offsite",
			{ ...options, params: { backupId, id } }
		);
	}

	delete(
		id: string,
		backupId: string,
		query: QueryOf<
			Operation<"/api/servers/{id}/backups/{backupId}", "delete">
		> = {},
		options?: RequestOptions
	) {
		return this.http.request("delete", "/api/servers/{id}/backups/{backupId}", {
			...options,
			params: { backupId, id },
			query,
		});
	}

	/** A short-lived link to download an offsite backup. */
	async downloadUrl(
		id: string,
		backupId: string,
		options?: RequestOptions
	): Promise<string> {
		const response = await this.http.send(
			"get",
			"/api/servers/{id}/backups/{backupId}/download",
			{ ...options, params: { backupId, id } }
		);
		const location = response.headers.get("location");
		if (!location) {
			throw new AlchemyError("The API did not return a download link");
		}
		return location;
	}
}

export class Schedules extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/schedules", {
			...options,
			params: { id },
		});
	}

	create(
		id: string,
		body: Schemas["CreateScheduleInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/schedules", {
			...options,
			body,
			params: { id },
		});
	}

	update(
		id: string,
		scheduleId: string,
		body: Schemas["UpdateScheduleInput"],
		options?: RequestOptions
	) {
		return this.http.request(
			"patch",
			"/api/servers/{id}/schedules/{scheduleId}",
			{ ...options, body, params: { id, scheduleId } }
		);
	}

	delete(id: string, scheduleId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/schedules/{scheduleId}",
			{ ...options, params: { id, scheduleId } }
		);
	}

	run(id: string, scheduleId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/schedules/{scheduleId}/run",
			{ ...options, params: { id, scheduleId } }
		);
	}
}

export class Players extends Resource {
	/** Who is online right now. */
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/players", {
			...options,
			params: { id },
		});
	}

	/** Kick, ban, op or whitelist a player. */
	action(
		id: string,
		body: Schemas["PlayerActionInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/players/action", {
			...options,
			body,
			params: { id },
		});
	}

	/** The op, whitelist and ban lists. */
	lists(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/players/lists", {
			...options,
			params: { id },
		});
	}
}

export class Mods extends Resource {
	installed(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/mods", {
			...options,
			params: { id },
		});
	}

	search(
		id: string,
		query: Query<"/api/servers/{id}/mods/search"> = {},
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/mods/search", {
			...options,
			params: { id },
			query,
		});
	}

	versions(
		id: string,
		projectId: string,
		query: Query<"/api/servers/{id}/mods/projects/{projectId}/versions"> = {},
		options?: RequestOptions
	) {
		return this.http.request(
			"get",
			"/api/servers/{id}/mods/projects/{projectId}/versions",
			{ ...options, params: { id, projectId }, query }
		);
	}

	install(
		id: string,
		body: Schemas["InstallModInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/mods/install", {
			...options,
			body,
			params: { id },
		});
	}

	remove(
		id: string,
		body: Schemas["RemoveModInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/mods/remove", {
			...options,
			body,
			params: { id },
		});
	}
}

export class Worlds extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/worlds", {
			...options,
			params: { id },
		});
	}

	activate(
		id: string,
		body: Schemas["ActivateWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/activate", {
			...options,
			body,
			params: { id },
		});
	}

	reset(
		id: string,
		body: Schemas["ResetWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/reset", {
			...options,
			body,
			params: { id },
		});
	}

	import(
		id: string,
		body: Schemas["ImportWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/import", {
			...options,
			body,
			params: { id },
		});
	}

	/** Pack a world into a zip in the server's files. */
	export(id: string, name: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/worlds/download", {
			...options,
			body: { name },
			params: { id },
		});
	}

	delete(id: string, name: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/worlds/{name}", {
			...options,
			params: { id, name },
		});
	}
}

export class Notifications extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/notifications", {
			...options,
			params: { id },
		});
	}

	/**
	 * Add a Discord, Slack, email or webhook channel. For a webhook the
	 * answer carries the signing secret once; keep it for
	 * {@link verifyWebhook}.
	 */
	create(
		id: string,
		body: Schemas["NotificationChannelInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/notifications", {
			...options,
			body,
			params: { id },
		});
	}

	update(
		id: string,
		channelId: string,
		body: Schemas["UpdateNotificationChannelInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}/notifications/{nid}", {
			...options,
			body,
			params: { id, nid: channelId },
		});
	}

	delete(id: string, channelId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/notifications/{nid}",
			{
				...options,
				params: { id, nid: channelId },
			}
		);
	}

	/** Send a test delivery to the channel. */
	test(id: string, channelId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/notifications/{nid}/test",
			{ ...options, params: { id, nid: channelId } }
		);
	}
}

export class Domains extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/domains", {
			...options,
			params: { id },
		});
	}

	add(
		id: string,
		body: Schemas["AddCustomDomainInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/domains", {
			...options,
			body,
			params: { id },
		});
	}

	verify(id: string, host: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/domains/{host}/verify",
			{
				...options,
				params: { host, id },
			}
		);
	}

	remove(id: string, host: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/domains/{host}", {
			...options,
			params: { host, id },
		});
	}

	/** Whether a vanity subdomain label is free. */
	available(label: string, options?: RequestOptions) {
		return this.http.request("get", "/api/subdomains/{label}/available", {
			...options,
			params: { label },
		});
	}
}

export class Members extends Resource {
	/** Members and open invites. Needs an owner key. */
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/members", {
			...options,
			params: { id },
		});
	}

	invite(
		id: string,
		body: Schemas["CreateInviteInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/members/invites", {
			...options,
			body,
			params: { id },
		});
	}

	revokeInvite(id: string, inviteId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/members/invites/{inviteId}",
			{ ...options, params: { id, inviteId } }
		);
	}

	update(
		id: string,
		memberId: string,
		body: Schemas["UpdateMemberInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}/members/{memberId}", {
			...options,
			body,
			params: { id, memberId },
		});
	}

	/** Remove a member; `"me"` leaves a server shared with you. */
	remove(id: string, memberId: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/members/{memberId}", {
			...options,
			params: { id, memberId },
		});
	}
}

/** Routes that need no API key. */
export class Platform extends Resource {
	/** Games, plans, locations and platform features. */
	catalog(options?: RequestOptions) {
		return this.http.request("get", "/api/catalog", options) as Promise<
			Record<string, unknown>
		>;
	}

	/** Live stock per plan and location. */
	availability(options?: RequestOptions) {
		return this.http.request("get", "/api/plans/availability", options);
	}

	minecraftVersions(
		query: Query<"/api/catalog/minecraft/versions">,
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/catalog/minecraft/versions", {
			...options,
			query,
		});
	}

	/** Platform status and uptime history. */
	status(options?: RequestOptions) {
		return this.http.request("get", "/api/status", options);
	}

	/** The public status of a server that turned its status page on. */
	serverStatus(label: string, options?: RequestOptions) {
		return this.http.request("get", "/api/public/servers/{label}", {
			...options,
			params: { label },
		});
	}

	/** Wake a sleeping server that allows public wakes. */
	wakeServer(
		label: string,
		body: Schemas["PublicWakeInput"] = {},
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/public/servers/{label}/wake", {
			...options,
			body,
			params: { label },
		});
	}
}

export class Account extends Resource {
	/** The account behind the API key. */
	get(options?: RequestOptions) {
		return this.http.request("get", "/api/account", options);
	}
}
