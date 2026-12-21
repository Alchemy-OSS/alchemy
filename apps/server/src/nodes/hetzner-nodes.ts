import {
	HetznerApiError,
	type HetznerClientOptions,
	hetznerDelete,
	hetznerGet,
	hetznerList,
	hetznerPost,
	hetznerPut,
	labelSelector,
} from "@alchemy/infra/hetzner-api";
import type { NodeKind, NodePort } from "@alchemy/shared/nodes";

/**
 * The Hetzner Cloud side of a Ryu node: its server, its Volume (the data
 * that outlives a server), its Primary IPv4 (the address that outlives a
 * server) and its Firewall. Every resource carries the node's labels and is
 * found by them, so each step is idempotent and a half-done one completes
 * when called again. Used by ./hetzner-node-provider.ts.
 */

export interface HetznerNodeSpec {
	/** The node's HTTPS front and who may reach it; null or absent: no such rule. */
	https?: { port: number; sources: readonly string[] } | null;
	id: string;
	image: string;
	kind: NodeKind;
	location: string;
	ports: readonly NodePort[];
	serverType: string;
	/** Gateway CIDRs the ports are open to; empty: no inbound rule. */
	sources: readonly string[];
	volumeGb: number;
}

export interface HetznerServer {
	id: number;
	ipv4: string | null;
	ipv4Id: number | null;
	status: string;
}

interface ApiServer {
	id: number;
	public_net?: { ipv4?: { id?: number; ip?: string } | null } | null;
	status: string;
}

interface ApiAction {
	error?: { code?: string; message?: string } | null;
	id: number;
	status: "error" | "running" | "success";
}

/** A Primary IPv4 kept from a previous server of the node. */
export interface KeptIp {
	datacenter: string | null;
	id: number;
}

export interface HetznerNodesOptions {
	client: HetznerClientOptions;
	/** Waits between polls (tests answer at once). */
	sleep?: (ms: number) => Promise<void>;
}

/** A Hetzner action that ended in `error`, with Hetzner's code. */
export class HetznerActionError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "HetznerActionError";
		this.code = code;
	}
}

const ERROR_CODE = /"code"\s*:\s*"([a-z_]+)"/;

/** Hetzner's error code of a failed request or action; null for anything else. */
export function hetznerErrorCode(error: unknown): string | null {
	if (error instanceof HetznerActionError) {
		return error.code;
	}
	if (error instanceof HetznerApiError) {
		return ERROR_CODE.exec(error.message)?.[1] ?? null;
	}
	return null;
}

/** The label every node resource carries with its node id. */
export const HETZNER_NODE_ID_LABEL = "alchemy-node-id";
const POLL_MS = 2000;
const ACTION_TIMEOUT_MS = 10 * 60_000;
const SHUTDOWN_TIMEOUT_MS = 90_000;
/** What a node keeps without its server, each billed until deleted. */
const KEPT_RESOURCES = [
	["/volumes", "volumes", {}],
	["/primary_ips", "primary_ips", {}],
	["/firewalls", "firewalls", {}],
	["/images", "images", { type: "snapshot" }],
] as const;
/** A Firewall still applied a moment after its server is deleted answers 409/422. */
const IN_USE_RETRIES = 10;

const nodeName = (spec: Pick<HetznerNodeSpec, "id">) =>
	`alchemy-node-${spec.id}`;

const toServer = (server: ApiServer): HetznerServer => ({
	id: server.id,
	ipv4: server.public_net?.ipv4?.ip ?? null,
	ipv4Id: server.public_net?.ipv4?.id ?? null,
	status: server.status,
});

/** Hetzner takes sources in CIDR notation only: a single address is its /32. */
const cidrs = (sources: readonly string[]): string[] =>
	sources.map((source) => (source.includes("/") ? source : `${source}/32`));

/**
 * The Firewall rules of a node: each port open to the gateway only, and
 * the HTTPS front of a named node (TCP 443) open to `NODE_HTTPS_SOURCES`.
 */
export function hetznerNodeFirewallRules(
	spec: Pick<HetznerNodeSpec, "https" | "ports" | "sources">
): Record<string, unknown>[] {
	const { https } = spec;
	const front =
		https && https.sources.length > 0
			? [
					{
						description: `node https ${https.port}`,
						direction: "in",
						port: String(https.port),
						protocol: "tcp",
						source_ips: cidrs(https.sources),
					},
				]
			: [];
	if (spec.sources.length === 0) {
		return front;
	}
	return [
		...front,
		...spec.ports.map((port) => ({
			description: `node ${port.protocol} ${port.port}`,
			direction: "in",
			port: String(port.port),
			protocol: port.protocol,
			source_ips: cidrs(spec.sources),
		})),
	];
}

export class HetznerNodes {
	private readonly client: HetznerClientOptions;
	private readonly sleep: (ms: number) => Promise<void>;

	constructor(options: HetznerNodesOptions) {
		this.client = options.client;
		this.sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
	}

	/** The labels of every resource of the node. */
	labels(spec: Pick<HetznerNodeSpec, "id" | "kind">): Record<string, string> {
		return {
			"alchemy-managed": "node",
			"alchemy-node-kind": spec.kind,
			[HETZNER_NODE_ID_LABEL]: spec.id,
		};
	}

	private list<T>(
		path: string,
		key: string,
		id: string,
		query: Record<string, string> = {}
	): Promise<T[]> {
		return hetznerList<T>(path, key, this.client, {
			...query,
			label_selector: labelSelector({ [HETZNER_NODE_ID_LABEL]: id }),
		});
	}

	/** Waits for an action to succeed; throws with Hetzner's error otherwise. */
	async waitAction(action: ApiAction | null | undefined): Promise<void> {
		if (!action) {
			return;
		}
		const deadline = Date.now() + ACTION_TIMEOUT_MS;
		let current = action;
		while (current.status === "running") {
			if (Date.now() > deadline) {
				throw new Error(`Hetzner action ${current.id} did not finish in time`);
			}
			await this.sleep(POLL_MS);
			const body = (await hetznerGet(
				`/actions/${current.id}`,
				this.client
			)) as {
				action: ApiAction;
			};
			current = body.action;
		}
		if (current.status === "error") {
			const code = current.error?.code ?? "error";
			throw new HetznerActionError(
				code,
				`Hetzner action ${current.id} failed: ${code} ${current.error?.message ?? ""}`.trim()
			);
		}
	}

	/** The node's Firewall with the rules of its spec (created or updated). */
	async ensureFirewall(spec: HetznerNodeSpec): Promise<number> {
		const rules = hetznerNodeFirewallRules(spec);
		const [existing] = await this.list<{ id: number }>(
			"/firewalls",
			"firewalls",
			spec.id
		);
		if (!existing) {
			const body = (await hetznerPost("/firewalls", this.client, {
				labels: this.labels(spec),
				name: nodeName(spec),
				rules,
			})) as { firewall: { id: number } };
			return body.firewall.id;
		}
		const body = (await hetznerPost(
			`/firewalls/${existing.id}/actions/set_rules`,
			this.client,
			{ rules }
		)) as { actions?: ApiAction[] };
		for (const action of body.actions ?? []) {
			await this.waitAction(action);
		}
		return existing.id;
	}

	/** The node's Volume (ext4), created in its location when missing. */
	async ensureVolume(spec: HetznerNodeSpec): Promise<number> {
		const [existing] = await this.list<{ id: number }>(
			"/volumes",
			"volumes",
			spec.id
		);
		if (existing) {
			return existing.id;
		}
		const body = (await hetznerPost("/volumes", this.client, {
			automount: false,
			format: "ext4",
			labels: this.labels(spec),
			location: spec.location,
			name: nodeName(spec),
			size: spec.volumeGb,
		})) as { action?: ApiAction; volume: { id: number } };
		await this.waitAction(body.action);
		return body.volume.id;
	}

	/** The id of the node's Volume, if it has one. */
	async findVolume(id: string): Promise<number | null> {
		const [volume] = await this.list<{ id: number }>("/volumes", "volumes", id);
		return volume?.id ?? null;
	}

	/** The node's server, if it has one. */
	async findServer(id: string): Promise<HetznerServer | null> {
		const [server] = await this.list<ApiServer>("/servers", "servers", id);
		return server ? toServer(server) : null;
	}

	/** The node's kept Primary IPv4 (and the datacenter it is bound to), if it has one. */
	async findPrimaryIp(id: string): Promise<KeptIp | null> {
		const [ip] = await this.list<{
			datacenter?: { name?: string } | null;
			id: number;
		}>("/primary_ips", "primary_ips", id);
		return ip ? { datacenter: ip.datacenter?.name ?? null, id: ip.id } : null;
	}

	/**
	 * A new server of the node with its Volume, Firewall and (when kept from
	 * a previous server) its Primary IPv4; running when this returns.
	 */
	async createServer(
		spec: HetznerNodeSpec,
		attach: { firewallId: number; keptIp: KeptIp | null; volumeId: number },
		userData: string
	): Promise<HetznerServer> {
		const body = (await hetznerPost("/servers", this.client, {
			automount: false,
			firewalls: [{ firewall: attach.firewallId }],
			image: spec.image,
			labels: this.labels(spec),
			// A kept Primary IP is bound to a datacenter: the server goes there.
			...(attach.keptIp?.datacenter
				? { datacenter: attach.keptIp.datacenter }
				: { location: spec.location }),
			name: nodeName(spec),
			public_net: {
				enable_ipv4: true,
				enable_ipv6: false,
				...(attach.keptIp ? { ipv4: attach.keptIp.id } : {}),
			},
			server_type: spec.serverType,
			start_after_create: true,
			user_data: userData,
			volumes: [attach.volumeId],
		})) as { action?: ApiAction; server: ApiServer };
		await this.waitAction(body.action);
		const server = await this.findServer(spec.id);
		if (!server) {
			throw new Error("Hetzner created the node's server but does not list it");
		}
		return server;
	}

	/** Keeps the server's Primary IPv4 when the server is deleted (a stop). */
	async keepPrimaryIp(spec: HetznerNodeSpec, ipv4Id: number): Promise<void> {
		await hetznerPut(`/primary_ips/${ipv4Id}`, this.client, {
			auto_delete: false,
			labels: this.labels(spec),
			name: nodeName(spec),
		});
	}

	/** Shuts the server down (power off after a grace period) and deletes it. */
	async deleteServer(server: HetznerServer): Promise<void> {
		if (server.status !== "off") {
			await this.shutdown(server.id);
		}
		const body = (await hetznerDelete(
			`/servers/${server.id}`,
			this.client
		).catch(ignoreNotFound)) as { action?: ApiAction } | null;
		await this.waitAction(body?.action);
	}

	private async shutdown(serverId: number): Promise<void> {
		const body = (await hetznerPost(
			`/servers/${serverId}/actions/shutdown`,
			this.client,
			{}
		)) as { action?: ApiAction };
		await this.waitAction(body.action);
		const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS;
		while (Date.now() < deadline) {
			const current = (await hetznerGet(
				`/servers/${serverId}`,
				this.client
			)) as {
				server: ApiServer;
			};
			if (current.server.status === "off") {
				return;
			}
			await this.sleep(POLL_MS);
		}
		const off = (await hetznerPost(
			`/servers/${serverId}/actions/poweroff`,
			this.client,
			{}
		)) as { action?: ApiAction };
		await this.waitAction(off.action);
	}

	/**
	 * Deletes the node's Volume, Primary IPv4, Firewall and snapshots (its
	 * server is gone): nothing of it is left billing.
	 */
	async deleteKept(id: string): Promise<void> {
		for (const [path, key, query] of KEPT_RESOURCES) {
			const items = await this.list<{ id: number }>(path, key, id, query);
			for (const item of items) {
				await this.deleteInUse(`${path}/${item.id}`);
			}
		}
	}

	/**
	 * What of the node still exists in Hetzner (server, Volume, Primary IP,
	 * Firewall, snapshot), as `volumes/123` entries: empty once it is all gone.
	 */
	async leftovers(id: string): Promise<string[]> {
		const found: string[] = [];
		for (const [path, key, query] of [
			["/servers", "servers", {}] as const,
			...KEPT_RESOURCES,
		]) {
			const items = await this.list<{ id: number }>(path, key, id, query);
			found.push(...items.map((item) => `${key}/${item.id}`));
		}
		return found;
	}

	/** DELETE, retried while Hetzner still sees the resource in use. */
	private async deleteInUse(path: string): Promise<void> {
		for (let attempt = 1; ; attempt += 1) {
			try {
				await hetznerDelete(path, this.client).catch(ignoreNotFound);
				return;
			} catch (error) {
				const inUse =
					error instanceof HetznerApiError &&
					(error.status === 409 ||
						error.status === 422 ||
						error.status === 423);
				if (!inUse || attempt >= IN_USE_RETRIES) {
					throw error;
				}
				await this.sleep(POLL_MS);
			}
		}
	}
}

/** A resource already gone counts as deleted. */
const ignoreNotFound = (error: unknown): null => {
	if (error instanceof HetznerApiError && error.status === 404) {
		return null;
	}
	throw error;
};
