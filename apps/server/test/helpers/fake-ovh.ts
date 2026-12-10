import {
	OvhApi,
	type OvhFetch,
	type OvhFlavor,
	type OvhInstance,
	type OvhQuota,
	type OvhVolume,
	ovhSignature,
} from "../../src/nodes/ovh-api";
import { type OvhClock, OvhNodes } from "../../src/nodes/ovh-nodes";

/**
 * OVHcloud Public Cloud faked at HTTP, for one project: the calls of
 * ../../src/nodes/ovh-api.ts with their signatures checked (a wrong one is
 * a 403, as on OVH). An instance is BUILD on create and ACTIVE at its next
 * read; a volume is `creating` and `available` at its next read; deletes
 * are gone at once. Tests read and change the state through the maps.
 */

export const FAKE_OVH_URL = "https://ovh.invalid/1.0";
export const FAKE_OVH_PROJECT = "project-1";
/** Test credentials (not real ones). */
export const FAKE_OVH_KEYS = {
	applicationKey: "app-key-not-real",
	applicationSecret: "app-secret-not-real",
	consumerKey: "consumer-key-not-real",
} as const;
/** The gateway a test node's ports are open to. */
export const FAKE_OVH_GATEWAY = "198.51.100.7/32";
/** `OVH_*` of a configured test project on this fake. */
export const OVH_TEST_ENV = {
	OVH_AGENT_BUNDLE_SHA256: "c".repeat(64),
	OVH_AGENT_BUNDLE_URL: "https://downloads.example.com/agent.js",
	OVH_APPLICATION_KEY: FAKE_OVH_KEYS.applicationKey,
	OVH_APPLICATION_SECRET: FAKE_OVH_KEYS.applicationSecret,
	OVH_CLOUD_PROJECT_SERVICE: FAKE_OVH_PROJECT,
	OVH_CONSUMER_KEY: FAKE_OVH_KEYS.consumerKey,
	OVH_ENDPOINT: "eu",
	OVH_NODE_INBOUND_SOURCES: FAKE_OVH_GATEWAY,
	OVH_REGION: "GRA11",
	OVH_REGIONS: "waw1",
} as const;
/** OVH's clock, ahead of the test clock. */
const OVH_TIME = 1_700_000_100;
const PROJECT_PREFIX = `/1.0/cloud/project/${FAKE_OVH_PROJECT}`;

export interface FakeOvhCall {
	body: Record<string, unknown> | null;
	method: string;
	/** Path below the project, with its query. */
	path: string;
}

const json = (status: number, body: unknown): Response =>
	new Response(body === null ? "" : JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

const notFound = (what: string): Response =>
	json(404, { class: "Client::NotFound", message: `${what} does not exist` });

/** A flavor as OVH lists it (`ram` in GB, as the API gives it). */
const flavor = (name: string, vcpus: number, ramGb: number): OvhFlavor => ({
	available: true,
	id: `flavor-${name}`,
	name,
	osType: "linux",
	ram: ramGb,
	vcpus,
});

export class FakeOvh {
	readonly calls: FakeOvhCall[] = [];
	readonly flavors: OvhFlavor[] = [
		flavor("b2-7", 2, 7),
		flavor("b2-15", 4, 15),
		flavor("b2-30", 8, 30),
		flavor("c3-4", 2, 4),
		flavor("c3-8", 4, 8),
	];
	readonly instances = new Map<string, OvhInstance & { userData: string }>();
	/** The next answer of a method and path prefix, once (`POST /instance`). */
	readonly failures = new Map<string, { message: string; status: number }>();
	quotas: OvhQuota[] = [];
	readonly volumes = new Map<string, OvhVolume & { type: string }>();
	private nextId = 1;
	/** Ids read once since their create (they settle at that read). */
	private readonly settled = new Set<string>();

	readonly fetch: OvhFetch = (input, init) =>
		Promise.resolve(this.handle(input, init));

	/** An `OvhNodes` on this fake, with a clock that never waits. */
	nodes(
		keys: Partial<Record<keyof typeof FAKE_OVH_KEYS, string>> = {}
	): OvhNodes {
		let now = 0;
		const clock: OvhClock = {
			now: () => now,
			sleep: (ms) => {
				now += ms;
				return Promise.resolve();
			},
		};
		return new OvhNodes({
			api: new OvhApi({
				...FAKE_OVH_KEYS,
				...keys,
				baseUrl: FAKE_OVH_URL,
				fetch: this.fetch,
				now: () => 1_700_000_000_000,
				projectId: FAKE_OVH_PROJECT,
				sleep: () => Promise.resolve(),
			}),
			clock,
		});
	}

	/** The project's calls as `<METHOD> <path>` (no reads of the clock). */
	operations(): string[] {
		return this.calls.map((call) => `${call.method} ${call.path}`);
	}

	private id(kind: string): string {
		const id = `${kind}-${String(this.nextId).padStart(8, "0")}-0000-0000`;
		this.nextId += 1;
		return id;
	}

	private signed(
		url: string,
		init: Parameters<OvhFetch>[1],
		body: string
	): boolean {
		const { headers } = init;
		const timestamp = Number(headers["X-Ovh-Timestamp"]);
		return (
			headers["X-Ovh-Application"] === FAKE_OVH_KEYS.applicationKey &&
			headers["X-Ovh-Consumer"] === FAKE_OVH_KEYS.consumerKey &&
			timestamp === OVH_TIME &&
			headers["X-Ovh-Signature"] ===
				ovhSignature({
					applicationSecret: FAKE_OVH_KEYS.applicationSecret,
					body,
					consumerKey: FAKE_OVH_KEYS.consumerKey,
					method: init.method,
					timestamp,
					url,
				})
		);
	}

	private handle(input: string, init: Parameters<OvhFetch>[1]): Response {
		const url = new URL(input);
		if (url.pathname === "/1.0/auth/time") {
			return json(200, OVH_TIME);
		}
		if (!url.pathname.startsWith(PROJECT_PREFIX)) {
			return notFound("The project");
		}
		const path = url.pathname.slice(PROJECT_PREFIX.length);
		const raw = init.body ?? "";
		const body =
			raw === "" ? null : (JSON.parse(raw) as Record<string, unknown>);
		this.calls.push({
			body,
			method: init.method,
			path: `${path}${url.search}`,
		});
		if (!this.signed(input, init, raw)) {
			return json(403, {
				class: "Client::Forbidden",
				message: "Invalid signature",
			});
		}
		const failure = [...this.failures.entries()].find(([key]) =>
			`${init.method} ${path}`.startsWith(key)
		);
		if (failure) {
			this.failures.delete(failure[0]);
			return json(failure[1].status, { message: failure[1].message });
		}
		return this.route(init.method, path, url.searchParams, body ?? {});
	}

	private route(
		method: string,
		path: string,
		query: URLSearchParams,
		body: Record<string, unknown>
	): Response {
		const [, kind, id, action] = path.split("/");
		const region = query.get("region");
		if (method === "GET" && !id) {
			return this.list(kind ?? "", region);
		}
		if (kind === "instance") {
			return this.instance(method, id, body);
		}
		if (kind === "volume") {
			return this.volume(method, id, action, body);
		}
		return notFound(path);
	}

	private list(kind: string, region: string | null): Response {
		const inRegion = <T extends { region: string }>(items: Iterable<T>) =>
			[...items].filter((item) => item.region === region);
		switch (kind) {
			case "flavor":
				return json(200, this.flavors);
			case "image":
				return json(200, [
					{ id: "image-ubuntu", name: "Ubuntu 24.04", status: "active" },
				]);
			case "instance":
				return json(200, inRegion(this.instances.values()));
			case "quota":
				return json(200, this.quotas);
			case "volume":
				return json(200, inRegion(this.volumes.values()));
			default:
				return notFound(kind);
		}
	}

	private instance(
		method: string,
		id: string | undefined,
		body: Record<string, unknown>
	): Response {
		if (method === "POST" && !id) {
			const created = {
				id: this.id("instance"),
				ipAddresses: [],
				name: String(body.name),
				region: String(body.region),
				status: "BUILD",
				userData: String(body.userData),
			};
			this.instances.set(created.id, created);
			return json(200, created);
		}
		const found = id ? this.instances.get(id) : undefined;
		if (!found) {
			return notFound(`Instance ${id}`);
		}
		if (method === "DELETE") {
			this.instances.delete(found.id);
			return json(200, null);
		}
		if (found.status === "BUILD" && this.settle(found.id)) {
			found.status = "ACTIVE";
			found.ipAddresses = [
				{ ip: "203.0.113.10", type: "public", version: 4 },
				{ ip: "2001:db8::10", type: "public", version: 6 },
				{ ip: "10.0.0.10", type: "private", version: 4 },
			];
		}
		return json(200, found);
	}

	private volume(
		method: string,
		id: string | undefined,
		action: string | undefined,
		body: Record<string, unknown>
	): Response {
		if (method === "POST" && !id) {
			const created = {
				attachedTo: [],
				id: this.id("volume"),
				name: String(body.name),
				region: String(body.region),
				size: Number(body.size),
				status: "creating",
				type: String(body.type),
			};
			this.volumes.set(created.id, created);
			return json(200, created);
		}
		const found = id ? this.volumes.get(id) : undefined;
		if (!found) {
			return notFound(`Volume ${id}`);
		}
		const instanceId = String(body.instanceId);
		if (method === "DELETE") {
			this.volumes.delete(found.id);
			return json(200, null);
		}
		if (action === "attach") {
			found.attachedTo = [...found.attachedTo, instanceId];
			found.status = "in-use";
		} else if (action === "detach") {
			found.attachedTo = found.attachedTo.filter(
				(entry) => entry !== instanceId
			);
			found.status = found.attachedTo.length > 0 ? "in-use" : "available";
		} else if (action === "upsize") {
			found.size = Number(body.size);
		} else if (found.status === "creating" && this.settle(found.id)) {
			found.status = "available";
		}
		return json(200, found);
	}

	/** True at the first read after a create (the resource settles then). */
	private settle(id: string): boolean {
		if (this.settled.has(id)) {
			return false;
		}
		this.settled.add(id);
		return true;
	}
}
