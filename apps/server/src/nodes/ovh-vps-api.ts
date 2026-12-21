import { parseOvhVpsStock } from "@alchemy/shared/ovh";

import { OvhApiError, type OvhFetch, ovhSignature } from "./ovh-api";

/**
 * The OVHcloud account API as paid OVH VPS use it (issue #116): VPS stock,
 * the order cart and its checkout, the order's delivery, and the VPS
 * itself (rebuild, start, stop, renewal). Requests are signed like the
 * Public Cloud client (./ovh-api.ts), with OVH's clock offset read once.
 * The types carry the fields Alchemy reads.
 */

export interface OvhVpsApiOptions {
	applicationKey: string;
	applicationSecret: string;
	/** The API root, e.g. `https://eu.api.ovh.com/1.0`. */
	baseUrl: string;
	consumerKey: string;
	fetch?: OvhFetch;
	now?: () => number;
	/** Per request; default 30 s. */
	timeoutMs?: number;
}

/** `vps.Task` (`state`: todo, doing, done, error, cancelled, ...). */
export interface OvhVpsTask {
	id: number;
	state: string;
}

type Method = "DELETE" | "GET" | "POST" | "PUT";

const DEFAULT_TIMEOUT_MS = 30_000;
const ERROR_TEXT_LIMIT = 300;
const MAX_CLOCK_OFFSET_SECONDS = 300;
/** One month, no commitment, the catalogue price. */
const MONTHLY = { duration: "P1M", pricingMode: "default", quantity: 1 };

const vpsPath = (serviceName: string, rest = ""): string =>
	`/vps/${encodeURIComponent(serviceName)}${rest}`;

export class OvhVpsApi {
	private readonly options: OvhVpsApiOptions;
	private offsetSeconds: number | null = null;

	constructor(options: OvhVpsApiOptions) {
		this.options = options;
	}

	private get doFetch(): OvhFetch {
		return this.options.fetch ?? (fetch as unknown as OvhFetch);
	}

	private nowSeconds(): number {
		return Math.floor((this.options.now ?? Date.now)() / 1000);
	}

	private signal(): AbortSignal {
		return AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	}

	private async timestamp(): Promise<number> {
		if (this.offsetSeconds === null) {
			const response = await this.doFetch(`${this.options.baseUrl}/auth/time`, {
				headers: { Accept: "application/json" },
				method: "GET",
				signal: this.signal(),
			});
			const offset = response.ok
				? Number(await response.json()) - this.nowSeconds()
				: Number.NaN;
			if (
				!Number.isSafeInteger(offset) ||
				Math.abs(offset) > MAX_CLOCK_OFFSET_SECONDS
			) {
				throw new Error(
					"OVH GET /auth/time failed or is too far from this host's clock"
				);
			}
			this.offsetSeconds = offset;
		}
		return this.nowSeconds() + this.offsetSeconds;
	}

	/** A signed request; the error names the operation and OVH's text only. */
	async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
		const { options } = this;
		const url = `${options.baseUrl}${path}`;
		const text = body === undefined ? "" : JSON.stringify(body);
		const timestamp = await this.timestamp();
		const headers: Record<string, string> = {
			Accept: "application/json",
			"X-Ovh-Application": options.applicationKey,
			"X-Ovh-Consumer": options.consumerKey,
			"X-Ovh-Signature": ovhSignature({
				applicationSecret: options.applicationSecret,
				body: text,
				consumerKey: options.consumerKey,
				method,
				timestamp,
				url,
			}),
			"X-Ovh-Timestamp": String(timestamp),
		};
		if (body !== undefined) {
			headers["Content-Type"] = "application/json";
		}
		const response = await this.doFetch(url, {
			...(body === undefined ? {} : { body: text }),
			headers,
			method,
			signal: this.signal(),
		});
		const raw = await response.text();
		if (!response.ok) {
			let parsed: { class?: unknown; message?: unknown } = {};
			try {
				parsed = JSON.parse(raw) as typeof parsed;
			} catch {
				parsed = { message: raw };
			}
			throw new OvhApiError({
				errorClass: typeof parsed.class === "string" ? parsed.class : null,
				message: String(parsed.message ?? "").slice(0, ERROR_TEXT_LIMIT),
				operation: `${method} ${path.split("?")[0]}`,
				status: response.status,
			});
		}
		return (raw === "" ? null : JSON.parse(raw)) as T;
	}

	/** Datacenters with the VPS model in stock for Linux (`GET /vps/order/rule/datacenter`). */
	async datacentersInStock(
		subsidiary: string,
		planCode: string
	): Promise<Set<string>> {
		const query = new URLSearchParams({ ovhSubsidiary: subsidiary, planCode });
		return parseOvhVpsStock(
			await this.request("GET", `/vps/order/rule/datacenter?${query}`)
		);
	}

	async createCart(subsidiary: string, description: string): Promise<string> {
		const cart = await this.request<{ cartId: string }>("POST", "/order/cart", {
			description,
			ovhSubsidiary: subsidiary,
		});
		await this.request("POST", `/order/cart/${cart.cartId}/assign`);
		return cart.cartId;
	}

	async addVps(cartId: string, planCode: string): Promise<number> {
		const item = await this.request<{ itemId: number }>(
			"POST",
			`/order/cart/${cartId}/vps`,
			{ ...MONTHLY, planCode }
		);
		return item.itemId;
	}

	async addVpsOption(
		cartId: string,
		itemId: number,
		planCode: string
	): Promise<void> {
		await this.request("POST", `/order/cart/${cartId}/vps/options`, {
			...MONTHLY,
			itemId,
			planCode,
		});
	}

	async configure(
		cartId: string,
		itemId: number,
		label: string,
		value: string
	): Promise<void> {
		await this.request(
			"POST",
			`/order/cart/${cartId}/item/${itemId}/configuration`,
			{ label, value }
		);
	}

	/** Orders the cart, paid with the account's preferred payment method. */
	async checkout(cartId: string): Promise<number> {
		const order = await this.request<{ orderId: number }>(
			"POST",
			`/order/cart/${cartId}/checkout`,
			{ autoPayWithPreferredPaymentMethod: true, waiveRetractationPeriod: true }
		);
		return order.orderId;
	}

	/** `checking`, `delivering`, `delivered`, `cancelled`, `notPaid`, ... */
	orderStatus(orderId: number): Promise<string> {
		return this.request("GET", `/me/order/${orderId}/status`);
	}

	/** The VPS an order delivered (its service name), once OVH lists it. */
	async orderedVps(orderId: number): Promise<string | null> {
		const ids = await this.request<number[]>(
			"GET",
			`/me/order/${orderId}/details`
		);
		for (const id of ids) {
			const detail = await this.request<{ domain?: string }>(
				"GET",
				`/me/order/${orderId}/details/${id}`
			);
			if (detail.domain?.startsWith("vps-")) {
				return detail.domain;
			}
		}
		return null;
	}

	/** `vps.VPS` (`state`: installing, running, stopped, maintenance, ...). */
	vps(serviceName: string): Promise<{ state: string }> {
		return this.request("GET", vpsPath(serviceName));
	}

	ips(serviceName: string): Promise<string[]> {
		return this.request("GET", vpsPath(serviceName, "/ips"));
	}

	/** The id of the VPS's available image with this name. */
	async imageId(serviceName: string, name: string): Promise<string | null> {
		const ids = await this.request<string[]>(
			"GET",
			vpsPath(serviceName, "/images/available")
		);
		for (const id of ids) {
			const image = await this.request<{ name: string }>(
				"GET",
				vpsPath(serviceName, `/images/available/${encodeURIComponent(id)}`)
			);
			if (image.name === name) {
				return id;
			}
		}
		return null;
	}

	/** Reinstalls the VPS with the image and the key (no password mail). */
	rebuild(
		serviceName: string,
		imageId: string,
		publicSshKey: string
	): Promise<OvhVpsTask> {
		return this.request("POST", vpsPath(serviceName, "/rebuild"), {
			doNotSendPassword: true,
			imageId,
			publicSshKey,
		});
	}

	start(serviceName: string): Promise<OvhVpsTask> {
		return this.request("POST", vpsPath(serviceName, "/start"));
	}

	stop(serviceName: string): Promise<OvhVpsTask> {
		return this.request("POST", vpsPath(serviceName, "/stop"));
	}

	task(serviceName: string, id: number): Promise<OvhVpsTask> {
		return this.request("GET", vpsPath(serviceName, `/tasks/${id}`));
	}

	/**
	 * Whether the VPS ends with its paid month (true: OVH deletes it at
	 * expiration, nothing more is charged) or renews (false).
	 */
	async setDeleteAtExpiration(
		serviceName: string,
		deleteAtExpiration: boolean
	): Promise<void> {
		await this.request("PUT", vpsPath(serviceName, "/serviceInfos"), {
			renew: { automatic: true, deleteAtExpiration, forced: false },
		});
	}
}
