import {
	OVH_VPS_DATACENTER_CODES,
	OVH_VPS_MODELS,
} from "@alchemy/shared/paid-hosts";

import { type OvhFetch, ovhSignature } from "../../src/nodes/ovh-api";

/**
 * The OVHcloud account API of paid OVH VPS (issue #116) faked at HTTP: the
 * calls of ../../src/nodes/ovh-vps-api.ts with their signatures checked (a
 * wrong one is a 403, as on OVH). Nothing here reaches OVH: a checkout
 * makes an order in this fake's memory, delivered after `deliveryReads`
 * status reads. Tests read and change the state through the fields.
 */

export const FAKE_OVH_VPS_URL = "https://ovh-vps.invalid/1.0";
/** Test credentials (not real ones). */
export const FAKE_OVH_VPS_KEYS = {
	applicationKey: "paid-ovh-app-key-not-real",
	applicationSecret: "paid-ovh-app-secret-not-real",
	consumerKey: "paid-ovh-consumer-key-not-real",
} as const;
export const FAKE_OVH_VPS_IMAGE = "Ubuntu 24.04";
export const FAKE_OVH_VPS_IPS = ["203.0.113.40", "2001:db8::40"];

/** OVH's clock runs this far ahead of the API's (the client corrects it). */
const OVH_CLOCK_AHEAD_SECONDS = 7;

const API_ROOT = /^\/1\.0/;
const CART_PATH =
	/^\/order\/cart\/([^/]+)\/(assign|vps|vps\/options|checkout)$/;
const ITEM_CONFIG_PATH = /^\/order\/cart\/([^/]+)\/item\/(\d+)\/configuration$/;
const ORDER_PATH = /^\/me\/order\/(\d+)\/(status|details)(?:\/(\d+))?$/;
const VPS_PATH = /^\/vps\/([^/]+)(\/.*)?$/;

export interface FakeOvhVpsRequest {
	body: Record<string, unknown> | null;
	method: string;
	/** Below `/1.0`, with its query. */
	path: string;
}

interface CartItem {
	config: Record<string, string>;
	itemId: number;
	options: string[];
	planCode: string;
}

export interface FakeOvhVpsMachine {
	datacenter: string;
	deleteAtExpiration: boolean;
	disks: string[];
	planCode: string;
	publicSshKey: string | null;
	rebuilds: number;
	state: string;
}

interface Order {
	cartId: string;
	delivered: boolean;
	reads: number;
	serviceName: string;
}

const json = (status: number, body: unknown): Response =>
	new Response(body === null ? "" : JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

const error = (status: number, message: string): Response =>
	json(status, { class: `Client::${status}`, message });

export class FakeOvhVps {
	readonly requests: FakeOvhVpsRequest[] = [];
	readonly carts = new Map<string, CartItem[]>();
	readonly orders = new Map<number, Order>();
	readonly vps = new Map<string, FakeOvhVpsMachine>();
	/** `planCode@DATACENTER` with no stock (the rule says so, a config fails). */
	readonly soldOut = new Set<string>();
	/** The stock rule still lists sold-out datacenters (stock gone since). */
	staleStock = false;
	/** Status reads before an order is delivered (0: at the first one). */
	deliveryReads = 0;
	/** Every order's status instead (`cancelled`, `notPaid`); null: delivery as above. */
	orderStatus: string | null = null;
	/** The next checkout's answer instead of an order (once). */
	checkoutFailure: { message: string; status: number } | null = null;
	private nextId = 1;
	/** The API host's clock (ms); OVH's runs {@link OVH_CLOCK_AHEAD_SECONDS} ahead. */
	private readonly now: () => number;

	constructor(now: () => number = Date.now) {
		this.now = now;
	}

	private ovhTime(): number {
		return Math.floor(this.now() / 1000) + OVH_CLOCK_AHEAD_SECONDS;
	}

	readonly fetch: OvhFetch = (input, init) =>
		Promise.resolve(this.handle(input, init));

	/** Checkouts, i.e. orders placed (each one a paid VPS on OVH). */
	checkouts(): number {
		return this.requests.filter(
			(request) =>
				request.method === "POST" && request.path.endsWith("/checkout")
		).length;
	}

	private signed(url: string, init: Parameters<OvhFetch>[1]): boolean {
		const { headers } = init;
		const timestamp = Number(headers["X-Ovh-Timestamp"]);
		return (
			headers["X-Ovh-Application"] === FAKE_OVH_VPS_KEYS.applicationKey &&
			headers["X-Ovh-Consumer"] === FAKE_OVH_VPS_KEYS.consumerKey &&
			Math.abs(timestamp - this.ovhTime()) < 5 &&
			headers["X-Ovh-Signature"] ===
				ovhSignature({
					applicationSecret: FAKE_OVH_VPS_KEYS.applicationSecret,
					body: init.body ?? "",
					consumerKey: FAKE_OVH_VPS_KEYS.consumerKey,
					method: init.method,
					timestamp,
					url,
				})
		);
	}

	private handle(input: string, init: Parameters<OvhFetch>[1]): Response {
		const url = new URL(input);
		const path = url.pathname.replace(API_ROOT, "");
		if (path === "/auth/time") {
			return json(200, this.ovhTime());
		}
		const raw = init.body ?? "";
		const body =
			raw === "" ? null : (JSON.parse(raw) as Record<string, unknown>);
		this.requests.push({
			body,
			method: init.method,
			path: `${path}${url.search}`,
		});
		if (!this.signed(input, init)) {
			return error(403, "Invalid signature");
		}
		return (
			this.order(init.method, path, url.searchParams, body ?? {}) ??
			this.machine(init.method, path, body ?? {}) ??
			error(404, `${path} does not exist`)
		);
	}

	private inStock(planCode: string, datacenter: string): boolean {
		return !this.soldOut.has(`${planCode}@${datacenter}`);
	}

	private id(): number {
		this.nextId += 1;
		return this.nextId - 1;
	}

	/** The order API: stock rule, cart, checkout, the account's orders. */
	private order(
		method: string,
		path: string,
		query: { get: (name: string) => string | null },
		body: Record<string, unknown>
	): Response | null {
		if (method === "GET" && path === "/vps/order/rule/datacenter") {
			const planCode = query.get("planCode") ?? "";
			return json(200, {
				datacenters: OVH_VPS_DATACENTER_CODES.map((datacenter) => ({
					datacenter,
					linuxStatus:
						this.staleStock || this.inStock(planCode, datacenter)
							? "available"
							: "out-of-stock",
				})),
			});
		}
		if (method === "POST" && path === "/order/cart") {
			const cartId = `cart-${this.id()}`;
			this.carts.set(cartId, []);
			return json(200, { cartId });
		}
		if (method === "POST") {
			const cart = path.match(CART_PATH);
			if (cart) {
				return this.cart(cart, body);
			}
			const item = path.match(ITEM_CONFIG_PATH);
			if (item) {
				return this.configure(item, body);
			}
		}
		const order = path.match(ORDER_PATH);
		return method === "GET" && order ? this.account(order) : null;
	}

	/** `POST /order/cart/{cartId}/(assign|vps|vps/options|checkout)`. */
	private cart(
		match: RegExpMatchArray,
		body: Record<string, unknown>
	): Response | null {
		const [, cartId = "", action] = match;
		const items = this.carts.get(cartId);
		if (!items) {
			return null;
		}
		if (action === "vps") {
			const itemId = this.id();
			items.push({
				config: {},
				itemId,
				options: [],
				planCode: String(body.planCode),
			});
			return json(200, { itemId });
		}
		if (action === "vps/options") {
			const item = items.find((entry) => entry.itemId === body.itemId);
			item?.options.push(String(body.planCode));
			return item ? json(200, {}) : error(400, "No such item");
		}
		return action === "checkout"
			? this.checkout(cartId, items)
			: json(200, null);
	}

	/** `POST /order/cart/{cartId}/item/{itemId}/configuration`. */
	private configure(
		match: RegExpMatchArray,
		body: Record<string, unknown>
	): Response {
		const item = this.carts
			.get(match[1] ?? "")
			?.find((entry) => entry.itemId === Number(match[2]));
		if (!item) {
			return error(404, "No such item");
		}
		const value = String(body.value);
		if (
			body.label === "vps_datacenter" &&
			!this.inStock(item.planCode, value)
		) {
			return error(
				400,
				`Datacenter ${value} is not available for ${item.planCode}`
			);
		}
		item.config[String(body.label)] = value;
		return json(200, { id: this.id() });
	}

	/** `GET /me/order/{orderId}/(status|details[/{id}])`. */
	private account(match: RegExpMatchArray): Response | null {
		const order = this.orders.get(Number(match[1]));
		if (!order) {
			return null;
		}
		if (match[2] === "status") {
			order.reads += 1;
			order.delivered ||= !this.orderStatus && order.reads > this.deliveryReads;
			const status = order.delivered ? "delivered" : "delivering";
			return json(200, this.orderStatus ?? status);
		}
		// The VPS shows in the order's details once it is delivered.
		return match[3]
			? json(200, { domain: order.delivered ? order.serviceName : "*" })
			: json(200, [Number(match[1]) * 10]);
	}

	private checkout(cartId: string, items: CartItem[]): Response {
		const failure = this.checkoutFailure;
		if (failure) {
			this.checkoutFailure = null;
			return error(failure.status, failure.message);
		}
		const [item] = items;
		const datacenter = item?.config.vps_datacenter;
		if (!(item && datacenter && item.config.vps_os)) {
			return error(400, "The cart is not fully configured");
		}
		const orderId = this.id();
		const serviceName = `vps-fake${orderId}.vps.ovh.net`;
		this.orders.set(orderId, {
			cartId,
			delivered: false,
			reads: 0,
			serviceName,
		});
		this.vps.set(serviceName, {
			datacenter,
			deleteAtExpiration: false,
			disks: item.options,
			planCode: item.planCode,
			publicSshKey: null,
			rebuilds: 0,
			state: "running",
		});
		this.carts.delete(cartId);
		return json(200, { orderId });
	}

	/** The VPS of the account (tasks are done at once). */
	private machine(
		method: string,
		path: string,
		body: Record<string, unknown>
	): Response | null {
		const match = path.match(VPS_PATH);
		if (!match) {
			return null;
		}
		const name = decodeURIComponent(match[1] ?? "");
		const vps = this.vps.get(name);
		if (!vps) {
			return error(404, `The VPS ${name} does not exist`);
		}
		const rest = `${method} ${match[2] ?? ""}`;
		const task = (id: number) => json(200, { id, state: "done" });
		switch (rest) {
			case "GET ":
				return json(200, { state: vps.state });
			case "GET /ips":
				return json(200, FAKE_OVH_VPS_IPS);
			case "GET /images/available":
				return json(200, ["img-debian", "img-ubuntu"]);
			case "GET /images/available/img-debian":
				return json(200, { name: "Debian 12" });
			case "GET /images/available/img-ubuntu":
				return json(200, { name: FAKE_OVH_VPS_IMAGE });
			case "POST /rebuild":
				vps.rebuilds += 1;
				vps.publicSshKey = String(body.publicSshKey);
				vps.state = "running";
				return task(this.id());
			case "POST /start":
				vps.state = "running";
				return task(this.id());
			case "POST /stop":
				vps.state = "stopped";
				return task(this.id());
			case "PUT /serviceInfos":
				vps.deleteAtExpiration = Boolean(
					(body.renew as { deleteAtExpiration?: unknown })?.deleteAtExpiration
				);
				return json(200, null);
			default:
				return rest.startsWith("GET /tasks/")
					? task(Number(rest.split("/").pop()))
					: null;
		}
	}
}

/** Every model's plan code (for tests that sell out a datacenter). */
export const FAKE_OVH_VPS_PLAN_CODES = OVH_VPS_MODELS.map(
	(model) => model.planCode
);
