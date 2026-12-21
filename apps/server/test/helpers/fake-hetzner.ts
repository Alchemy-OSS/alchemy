import type { FetchLike } from "@alchemy/infra/hetzner-api";

/**
 * Hetzner Cloud faked at HTTP: the endpoints a Hetzner node uses
 * (servers, volumes, primary IPs, firewalls, snapshots, actions), from in-memory
 * state, with Hetzner's rules that matter here: a Volume, a Primary IP or a
 * Firewall still in use by a server cannot be deleted, a server's own
 * Primary IP goes with it unless `auto_delete` is false, list endpoints
 * filter by `label_selector`, a server type with no stock in a location
 * is listed unavailable there by `GET /server_types` and a create there
 * answers `resource_unavailable`. Every request is recorded.
 */

interface Labeled {
	id: number;
	labels: Record<string, string>;
	name: string;
}

export interface FakeServer extends Labeled {
	datacenter: string;
	firewalls: number[];
	ipv4Id: number;
	location: string;
	serverType: string;
	status: "off" | "running";
	userData: string;
	volumes: number[];
}

export interface FakeVolume extends Labeled {
	format: string;
	location: string;
	size: number;
}

export interface FakePrimaryIp extends Labeled {
	autoDelete: boolean;
	datacenter: string;
	ip: string;
}

export interface FakeFirewall extends Labeled {
	rules: unknown[];
}

export interface RecordedRequest {
	body: Record<string, unknown> | null;
	method: string;
	path: string;
}

const json = (status: number, body: unknown): Response =>
	new Response(body === null ? "" : JSON.stringify(body), { status });
const error = (status: number, code: string) =>
	json(status, { error: { code, message: code } });

const matches = (item: Labeled, selector: string | null): boolean =>
	(selector ?? "")
		.split(",")
		.filter(Boolean)
		.every((pair) => {
			const [key, value] = pair.split("=");
			return item.labels[key ?? ""] === value;
		});

export class FakeHetzner {
	readonly servers = new Map<number, FakeServer>();
	readonly volumes = new Map<number, FakeVolume>();
	readonly primaryIps = new Map<number, FakePrimaryIp>();
	readonly firewalls = new Map<number, FakeFirewall>();
	/** Snapshot images (`GET /images?type=snapshot`). */
	readonly images = new Map<number, Labeled>();
	/** Ids whose DELETE answers success but stay (a leak the leftover check must see). */
	readonly keepOnDelete = new Set<number>();
	readonly requests: RecordedRequest[] = [];
	/** The next action answers this error (one shot). */
	failNextAction: string | null = null;
	/** Server types `GET /server_types` lists, each in these locations. */
	readonly stock = {
		locations: ["fsn1", "nbg1", "hel1"],
		types: ["cx23", "cx33", "cx43", "cx53", "cpx32"],
	};
	/**
	 * `type@location` pairs with no stock: listed unavailable, and a create
	 * of that type there fails. `staleStock`: the list still shows them
	 * available (stock ran out between the read and the create).
	 */
	readonly soldOut = new Set<string>();
	staleStock = false;
	private nextId = 100;

	private id(): number {
		this.nextId += 1;
		return this.nextId;
	}

	/** A snapshot with these labels (made outside the driver, e.g. by hand). */
	addSnapshot(labels: Record<string, string>): number {
		const id = this.id();
		this.images.set(id, { id, labels, name: `snapshot-${id}` });
		return id;
	}

	private action(): { id: number; status: string; error?: unknown } {
		const id = this.id();
		if (this.failNextAction) {
			const code = this.failNextAction;
			this.failNextAction = null;
			return { error: { code, message: code }, id, status: "error" };
		}
		// Running when started; `GET /actions/<id>` then reports it done.
		return { id, status: "running" };
	}

	readonly fetch: FetchLike = async (input, init) => {
		const url = new URL(input);
		const method = init?.method ?? "GET";
		const body = init?.body
			? (JSON.parse(init.body) as Record<string, unknown>)
			: null;
		const path = url.pathname.replace("/v1", "");
		this.requests.push({ body, method, path });
		return await Promise.resolve(
			this.route(method, path, body, url.searchParams.get("label_selector"))
		);
	};

	private list(
		key: string,
		items: Iterable<Labeled>,
		selector: string | null
	): Response {
		const found = [...items].filter((item) => matches(item, selector));
		return json(200, {
			[key]: found.map((item) => this.view(key, item)),
			meta: { pagination: { next_page: null } },
		});
	}

	private view(key: string, item: Labeled): unknown {
		if (key === "servers") {
			const server = item as FakeServer;
			const ip = this.primaryIps.get(server.ipv4Id);
			return {
				id: server.id,
				public_net: { ipv4: ip ? { id: ip.id, ip: ip.ip } : null },
				status: server.status,
			};
		}
		if (key === "primary_ips") {
			const ip = item as FakePrimaryIp;
			return { datacenter: { name: ip.datacenter }, id: ip.id, ip: ip.ip };
		}
		return { id: item.id };
	}

	private route(
		method: string,
		path: string,
		body: Record<string, unknown> | null,
		selector: string | null
	): Response {
		const [, kind, rawId, , verb] = path.split("/");
		const id = Number(rawId);
		if (kind === "actions") {
			return json(200, { action: { id, status: "success" } });
		}
		if (kind === "server_types" && method === "GET") {
			return this.serverTypes();
		}
		if (method === "GET" && rawId === undefined) {
			const collections: Record<string, Iterable<Labeled>> = {
				firewalls: this.firewalls.values(),
				images: this.images.values(),
				primary_ips: this.primaryIps.values(),
				servers: this.servers.values(),
				volumes: this.volumes.values(),
			};
			const items = collections[kind ?? ""];
			return items
				? this.list(kind ?? "", items, selector)
				: error(404, "not_found");
		}
		if (kind === "servers") {
			return this.serverRoute(method, id, verb, body);
		}
		if (kind === "volumes" && method === "POST") {
			return this.createVolume(body);
		}
		if (kind === "firewalls" && method === "POST") {
			return this.firewallRoute(id, verb, body);
		}
		if (kind === "primary_ips" && method === "PUT") {
			return this.updatePrimaryIp(id, body);
		}
		if (method === "DELETE") {
			return this.deleteRoute(kind ?? "", id);
		}
		return error(404, "not_found");
	}

	private createVolume(body: Record<string, unknown> | null): Response {
		const volume: FakeVolume = {
			format: String(body?.format),
			id: this.id(),
			labels: body?.labels as Record<string, string>,
			location: String(body?.location),
			name: String(body?.name),
			size: Number(body?.size),
		};
		this.volumes.set(volume.id, volume);
		return json(201, { action: this.action(), volume: { id: volume.id } });
	}

	private firewallRoute(
		id: number,
		verb: string | undefined,
		body: Record<string, unknown> | null
	): Response {
		if (verb === "set_rules") {
			const firewall = this.firewalls.get(id);
			if (!firewall) {
				return error(404, "not_found");
			}
			firewall.rules = body?.rules as unknown[];
			return json(201, { actions: [this.action()] });
		}
		const firewall: FakeFirewall = {
			id: this.id(),
			labels: body?.labels as Record<string, string>,
			name: String(body?.name),
			rules: body?.rules as unknown[],
		};
		this.firewalls.set(firewall.id, firewall);
		return json(201, { actions: [], firewall: { id: firewall.id } });
	}

	private updatePrimaryIp(
		id: number,
		body: Record<string, unknown> | null
	): Response {
		const ip = this.primaryIps.get(id);
		if (!ip) {
			return error(404, "not_found");
		}
		ip.autoDelete = body?.auto_delete as boolean;
		ip.labels = body?.labels as Record<string, string>;
		return json(200, { primary_ip: { id } });
	}

	private inUse(kind: string, id: number): boolean {
		const uses: Record<string, (server: FakeServer) => boolean> = {
			firewalls: (server) => server.firewalls.includes(id),
			primary_ips: (server) => server.ipv4Id === id,
			volumes: (server) => server.volumes.includes(id),
		};
		const use = uses[kind];
		return use ? [...this.servers.values()].some(use) : false;
	}

	private deleteRoute(kind: string, id: number): Response {
		const maps: Record<string, Map<number, Labeled>> = {
			firewalls: this.firewalls,
			images: this.images,
			primary_ips: this.primaryIps,
			volumes: this.volumes,
		};
		const map = maps[kind];
		if (!map?.has(id)) {
			return error(404, "not_found");
		}
		if (this.inUse(kind, id)) {
			return error(409, "resource_in_use");
		}
		if (!this.keepOnDelete.has(id)) {
			map.delete(id);
		}
		return json(204, null);
	}

	private serverRoute(
		method: string,
		id: number,
		verb: string | undefined,
		body: Record<string, unknown> | null
	): Response {
		if (method === "POST" && Number.isNaN(id)) {
			return this.createServer(body ?? {});
		}
		const server = this.servers.get(id);
		if (!server) {
			return error(404, "not_found");
		}
		if (method === "GET") {
			return json(200, { server: this.view("servers", server) });
		}
		if (method === "POST" && (verb === "shutdown" || verb === "poweroff")) {
			server.status = "off";
			return json(201, { action: this.action() });
		}
		if (method === "DELETE") {
			this.servers.delete(id);
			const ip = this.primaryIps.get(server.ipv4Id);
			if (ip?.autoDelete) {
				this.primaryIps.delete(ip.id);
			}
			return json(200, { action: this.action() });
		}
		return error(404, "not_found");
	}

	private serverTypes(): Response {
		const { locations, types } = this.stock;
		return json(200, {
			meta: { pagination: { next_page: null } },
			server_types: types.map((name) => ({
				architecture: "x86",
				deprecation: null,
				locations: locations.map((location) => ({
					available:
						this.staleStock || !this.soldOut.has(`${name}@${location}`),
					deprecation: null,
					name: location,
				})),
				name,
			})),
		});
	}

	private createServer(body: Record<string, unknown>): Response {
		const publicNet = body.public_net as { ipv4?: number };
		let ip = publicNet.ipv4 ? this.primaryIps.get(publicNet.ipv4) : undefined;
		if (publicNet.ipv4 && (!ip || this.inUse("primary_ips", ip.id))) {
			return error(422, "primary_ip_assigned");
		}
		const location =
			String(body.location ?? body.datacenter).split("-")[0] ?? "";
		const datacenter = String(body.datacenter ?? `${location}-dc3`);
		if (this.soldOut.has(`${String(body.server_type)}@${location}`)) {
			return error(412, "resource_unavailable");
		}
		if (!ip) {
			ip = {
				autoDelete: true,
				datacenter,
				id: this.id(),
				ip: `203.0.113.${this.primaryIps.size + 10}`,
				labels: {},
				name: "auto",
			};
			this.primaryIps.set(ip.id, ip);
		}
		const server: FakeServer = {
			datacenter,
			firewalls: (body.firewalls as { firewall: number }[]).map(
				(entry) => entry.firewall
			),
			id: this.id(),
			ipv4Id: ip.id,
			labels: body.labels as Record<string, string>,
			location,
			name: String(body.name),
			serverType: String(body.server_type),
			status: "running",
			userData: String(body.user_data),
			volumes: body.volumes as number[],
		};
		this.servers.set(server.id, server);
		return json(201, {
			action: this.action(),
			root_password: null,
			server: this.view("servers", server),
		});
	}
}
