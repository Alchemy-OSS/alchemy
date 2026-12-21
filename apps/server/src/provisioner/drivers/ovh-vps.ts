import type {
	GameServerHost,
	GameServerOvhVps,
} from "@alchemy/db/models/game-server-host";
import { splitList } from "@alchemy/infra/boot-shell";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";
import {
	OVH_VPS_STATE_DIR,
	ovhVpsInstallScript,
	ovhVpsRefreshScript,
} from "@alchemy/infra/ovh-vps-boot";
import {
	runOverSsh,
	type SshRunner,
	type SshRunResult,
	sshPublicKeyOf,
} from "@alchemy/infra/ssh-run";
import { paidOvhVps } from "@alchemy/shared/paid-hosts";

import type { PaidOvhConfig } from "../../config-paid-hosts";
import { createLogger } from "../../lib/logger";
import {
	assertStartsAllowed,
	type StartsSwitch,
} from "../../lib/starts-paused";
import { gameServerNodeSpec } from "../../nodes/node-spec";
import { isOvhNotFound, OvhApiError } from "../../nodes/ovh-api";
import { type OvhClock, realClock } from "../../nodes/ovh-nodes";
import type { OvhVpsApi, OvhVpsTask } from "../../nodes/ovh-vps-api";
import { ProviderRefusal } from "../../nodes/provider-refusal";
import type { AgentBundleSource } from "../../services/agent-bundle-host";
import { startsGame } from "../lifecycle";
import { keepsVmDown } from "./alchemy";
import { ovhGameInboundRules } from "./ovh";
import type { DriverContext, DriverResult, ProvisionDriver } from "./types";

const log = createLogger("ovh-vps");

/** How long an order may take to be delivered before the job fails (it resumes). */
export const OVH_VPS_DELIVERY_TIMEOUT_MS = 60 * 60_000;
const POLL_MS = 15_000;
const TASK_TIMEOUT_MS = 30 * 60_000;
const SSH_TIMEOUT_MS = 20 * 60_000;
const AGENT_TIMEOUT_MS = 15 * 60_000;
/** The default user of OVH's Ubuntu images (sudo without a password). */
const SSH_USER = "ubuntu";

/** No stock of the VPS model in the datacenter: the router places it elsewhere. */
export class PaidHostOutOfStock extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PaidHostOutOfStock";
	}
}

const STOCK_WORDS = /stock|unavailable|not available|no more/i;

export interface OvhVpsDriverOptions extends StartsSwitch {
	agentConnectTimeoutMs?: number;
	api: OvhVpsApi;
	bundle: AgentBundleSource;
	clock?: OvhClock;
	config: PaidOvhConfig;
	/** The agents' control plane URL. */
	controlPlaneUrl: string;
	deliveryTimeoutMs?: number;
	/** Runs the install over SSH (tests pass a fake). */
	ssh?: SshRunner;
	/** Operator break-glass keys (GS_SSH_KEYS). */
	sshKeys: string | null;
}

/**
 * Issue #116: paid always-on servers on an OVH VPS, billed monthly. The
 * first deploy (queued by the cleared payment, never before) orders one VPS
 * through the order API: cart, the plan's model (`paidOvhVps`) in the
 * placed datacenter, checkout paid with the account's payment method. The
 * cart id is stored before the checkout and the order id after it, so a
 * retried job never orders twice: it waits for the delivery instead (a
 * job that waits past {@link OVH_VPS_DELIVERY_TIMEOUT_MS} fails and the
 * next one resumes). The delivered VPS is rebuilt with the API's SSH key
 * and the agent installed over SSH; later starts start the VPS and write
 * the job's token. A hibernate stops it; a lapsed (suspended) or deleted
 * server's VPS ends with its paid month (`deleteAtExpiration`), the
 * earliest OVH lets a VPS go without a mailed confirmation.
 */
export class OvhVpsDriver implements ProvisionDriver {
	readonly name = "ovh" as const;
	readonly networkJobsRedeployAgent = false;
	private readonly options: OvhVpsDriverOptions;

	constructor(options: OvhVpsDriverOptions) {
		this.options = options;
	}

	private get clock(): OvhClock {
		return this.options.clock ?? realClock;
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const { host } = ctx.server;
		if (host?.provider !== "ovh-vps") {
			throw new Error("The server is not placed on an OVH VPS");
		}
		if (ctx.action === "destroy") {
			return await this.destroy(ctx, host);
		}
		if (ctx.scope === "network" && !keepsVmDown(ctx)) {
			ctx.log(
				"OVH VPS: the VPS filters its own inbound traffic; changed ports apply at its next start."
			);
			return {};
		}
		if (keepsVmDown(ctx)) {
			return await this.sleep(ctx, host);
		}
		if (startsGame({ action: ctx.action, scope: ctx.scope ?? null })) {
			assertStartsAllowed(this.options);
		}
		return await this.up(ctx, host);
	}

	/** deploy, wake, full redeploy: the VPS (ordered once), the agent on it. */
	private async up(
		ctx: DriverContext,
		host: GameServerHost
	): Promise<DriverResult> {
		const { api } = this.options;
		let vps = host.ovhVps ?? null;
		if (!vps) {
			if (ctx.action !== "deploy") {
				throw new ProviderRefusal(
					"resource_gone",
					"This server has no OVH VPS: only its first deploy orders one"
				);
			}
			vps = await this.order(ctx, host);
		}
		const serviceName = vps.serviceName ?? (await this.delivered(ctx, vps));
		vps = await this.save(ctx, { serviceName });
		const state = await api
			.vps(serviceName)
			.then((found) => found.state)
			.catch((error: unknown) => {
				if (isOvhNotFound(error)) {
					return null;
				}
				throw error;
			});
		if (!state) {
			throw new ProviderRefusal(
				"resource_gone",
				`OVH VPS ${serviceName} no longer exists (it expired or was removed outside Alchemy)`
			);
		}
		// Paid again after a lapse: it renews with its subscription again (a
		// cancel at period end is the billing hook's, untouched by a start).
		if (!vps.installed || vps.ending) {
			await api.setDeleteAtExpiration(serviceName, false);
			vps = await this.save(ctx, { ending: false });
		}
		if (!vps.installed) {
			await this.rebuild(ctx, serviceName);
		} else if (state !== "running") {
			ctx.log(`OVH VPS: starting ${serviceName}...`);
			await this.task(ctx, serviceName, await api.start(serviceName));
		}
		const ips = await api.ips(serviceName);
		const ipv4 = ips.find((ip) => !ip.includes(":")) ?? null;
		const ipv6 = ips.find((ip) => ip.includes(":"))?.split("/")[0] ?? null;
		if (!ipv4) {
			throw new Error(`OVH VPS ${serviceName} has no IPv4 address`);
		}
		const hostKey = await this.install(ctx, ipv4, vps);
		await this.save(ctx, { hostKey, installed: true });
		await ctx.updateServer({ ipv4, ipv6 });
		await this.awaitAgent(ctx);
		return { ipv4, ipv6 };
	}

	/** The one order of the server; nothing is bought before the checkout. */
	private async order(
		ctx: DriverContext,
		host: GameServerHost
	): Promise<GameServerOvhVps> {
		const { api, config } = this.options;
		const vps = paidOvhVps(ctx.server.planId);
		if (!vps) {
			throw new Error(`Plan ${ctx.server.planId} has no OVH VPS`);
		}
		const serverId = ctx.server._id.toString();
		ctx.log(
			`OVH VPS: ordering a ${vps.model.planCode} in ${host.location} (one month)...`
		);
		const cartId = await api.createCart(
			config.subsidiary,
			`Alchemy ${serverId}`
		);
		try {
			const itemId = await api.addVps(cartId, vps.model.planCode);
			await api.configure(cartId, itemId, "vps_datacenter", host.location);
			await api.configure(cartId, itemId, "vps_os", config.image);
			if (vps.extraDisk) {
				await api.addVpsOption(cartId, itemId, vps.extraDisk.planCode);
			}
		} catch (error) {
			throw this.refusedForStock(error) ?? error;
		}
		// From here an order may exist: a retried job never orders again.
		await this.save(ctx, {
			cartId,
			installed: false,
			orderId: null,
			serviceName: null,
		});
		let orderId: number;
		try {
			orderId = await api.checkout(cartId);
		} catch (error) {
			// OVH refused it (4xx): nothing was ordered.
			if (error instanceof OvhApiError && error.status < 500) {
				await this.forget(ctx);
				throw this.refusedForStock(error) ?? error;
			}
			throw error;
		}
		ctx.log(`OVH VPS: order ${orderId} placed; waiting for its delivery...`);
		return await this.save(ctx, { orderId });
	}

	private refusedForStock(error: unknown): PaidHostOutOfStock | null {
		return error instanceof OvhApiError &&
			error.status < 500 &&
			STOCK_WORDS.test(error.detail)
			? new PaidHostOutOfStock(error.message)
			: null;
	}

	/** Waits for the order's VPS; the job fails at the deadline (the next one resumes). */
	private async delivered(
		ctx: DriverContext,
		vps: GameServerOvhVps
	): Promise<string> {
		const { api } = this.options;
		if (vps.orderId === null) {
			throw new Error(
				`The OVH checkout of cart ${vps.cartId} got no answer: check the account's orders; no second VPS is ordered`
			);
		}
		const deadline =
			this.clock.now() +
			(this.options.deliveryTimeoutMs ?? OVH_VPS_DELIVERY_TIMEOUT_MS);
		for (;;) {
			const status = await api.orderStatus(vps.orderId);
			if (status === "delivered") {
				const serviceName = await api.orderedVps(vps.orderId);
				if (serviceName) {
					ctx.log(`OVH VPS: order ${vps.orderId} delivered ${serviceName}.`);
					return serviceName;
				}
			}
			if (status === "cancelled") {
				// Nothing was delivered nor billed: the record goes, and the
				// server's next deploy places and orders it again.
				await this.forget(ctx);
				throw new Error(
					`OVH order ${vps.orderId} was cancelled and delivered nothing; the next deploy orders again`
				);
			}
			if (status === "notPaid") {
				throw new Error(
					`OVH order ${vps.orderId} is not paid: pay or cancel it in the OVH account; no second VPS is ordered`
				);
			}
			if (this.clock.now() >= deadline || ctx.signal.aborted) {
				throw new Error(
					`OVH order ${vps.orderId} is not delivered yet (${status}); the next job keeps waiting for it`
				);
			}
			await this.clock.sleep(POLL_MS, ctx.signal);
		}
	}

	/** Reinstalls the VPS with the image and the API's key (its first start only). */
	private async rebuild(
		ctx: DriverContext,
		serviceName: string
	): Promise<void> {
		const { api, config } = this.options;
		const imageId = await api.imageId(serviceName, config.image);
		if (!imageId) {
			throw new Error(
				`OVH VPS ${serviceName} offers no image "${config.image}"`
			);
		}
		ctx.log(`OVH VPS: installing ${config.image} on ${serviceName}...`);
		const task = await api.rebuild(
			serviceName,
			imageId,
			sshPublicKeyOf(config.sshKey)
		);
		await this.task(ctx, serviceName, task);
	}

	/** Runs the install (first start) or the refresh (later starts) over SSH. */
	private async install(
		ctx: DriverContext,
		ipv4: string,
		vps: GameServerOvhVps
	): Promise<string> {
		const { bundle, config, controlPlaneUrl, sshKeys } = this.options;
		const { sha256, url } = await bundle.resolve();
		const agent = {
			agentBundleSha256: sha256,
			agentBundleUrl: url,
			agentEnv: nodeAgentEnv({
				controlPlaneUrl,
				nodeId: ctx.server._id.toString(),
				stateDir: OVH_VPS_STATE_DIR,
				token: ctx.agentToken,
			}),
			authorizedKeys: splitList(sshKeys ?? undefined),
		};
		const { ports } = gameServerNodeSpec(ctx.server, "ovh-vps");
		const script = vps.installed
			? ovhVpsRefreshScript(agent)
			: ovhVpsInstallScript({
					...agent,
					inbound: [
						...ovhGameInboundRules(ports),
						{
							ipv6Everyone: false,
							port: 22,
							protocol: "tcp",
							sources: config.sshSources,
						},
					],
				});
		ctx.log(
			vps.installed
				? "OVH VPS: writing the agent's new token..."
				: "OVH VPS: installing the game host over SSH..."
		);
		const deadline = this.clock.now() + SSH_TIMEOUT_MS;
		for (;;) {
			let result: SshRunResult;
			try {
				result = await (this.options.ssh ?? runOverSsh)({
					expectedHostKey: vps.hostKey ?? null,
					host: ipv4,
					privateKey: config.sshKey,
					script,
					timeoutMs: SSH_TIMEOUT_MS,
					username: SSH_USER,
				});
			} catch (error) {
				// SSH comes up a while after a rebuild: retried until the deadline.
				if (this.clock.now() >= deadline || ctx.signal.aborted) {
					throw error;
				}
				await this.clock.sleep(POLL_MS, ctx.signal);
				continue;
			}
			// A script that ran and failed is final.
			if (result.exitCode !== 0) {
				throw new Error(
					`The install on the OVH VPS failed (exit ${result.exitCode}): ${result.output.slice(-500)}`
				);
			}
			return result.hostKey;
		}
	}

	/** hibernate: the VPS stops; a lapsed server's VPS ends with its paid month. */
	private async sleep(
		ctx: DriverContext,
		host: GameServerHost
	): Promise<DriverResult> {
		const serviceName = host.ovhVps?.serviceName;
		if (!serviceName) {
			return {};
		}
		const { api } = this.options;
		const lapsed = ctx.server.status === "suspended";
		if (lapsed) {
			ctx.log(`OVH VPS: ${serviceName} ends with its paid month.`);
			await api.setDeleteAtExpiration(serviceName, true);
			await this.save(ctx, { ending: true });
		}
		ctx.log(`OVH VPS: stopping ${serviceName}...`);
		await this.ignoreGone(
			api.stop(serviceName).then((task) => this.task(ctx, serviceName, task))
		);
		return {};
	}

	/** destroy: the VPS ends with its paid month (OVH deletes it then). */
	private async destroy(
		ctx: DriverContext,
		host: GameServerHost
	): Promise<DriverResult> {
		const { api } = this.options;
		const vps = host.ovhVps ?? null;
		let serviceName = vps?.serviceName ?? null;
		if (!serviceName && vps?.orderId) {
			const status = await api.orderStatus(vps.orderId);
			if (status !== "cancelled") {
				serviceName = await api.orderedVps(vps.orderId);
				if (!serviceName) {
					throw new Error(
						`OVH order ${vps.orderId} is not delivered yet (${status}): the delete is retried until its VPS can be ended`
					);
				}
			}
		}
		if (serviceName) {
			ctx.log(
				`OVH VPS: ${serviceName} ends with its paid month; stopping it...`
			);
			await this.ignoreGone(api.setDeleteAtExpiration(serviceName, true));
			await this.ignoreGone(api.stop(serviceName));
		} else if (vps && vps.orderId === null) {
			// The checkout got no answer: an order may exist that nothing tracks.
			ctx.log(
				`OVH VPS: the checkout of cart ${vps.cartId} got no answer; check the account's orders`
			);
			log.error("OVH VPS checkout without an answer on a deleted server", {
				cartId: vps.cartId,
				serverId: ctx.server._id.toString(),
			});
		}
		await ctx.updateServer({ host: { ...host, ovhVps: null } });
		return { ipv4: null, ipv6: null };
	}

	/** Drops the server's order record: nothing was ordered, or it delivered nothing. */
	private async forget(ctx: DriverContext): Promise<void> {
		const next = { ...(ctx.server.host as GameServerHost), ovhVps: null };
		await ctx.updateServer({ host: next });
		Object.assign(ctx.server, { host: next });
	}

	private async ignoreGone(work: Promise<unknown>): Promise<void> {
		try {
			await work;
		} catch (error) {
			if (!isOvhNotFound(error)) {
				throw error;
			}
		}
	}

	/** Waits for a VPS task to finish. */
	private async task(
		ctx: DriverContext,
		serviceName: string,
		started: OvhVpsTask
	): Promise<void> {
		const deadline = this.clock.now() + TASK_TIMEOUT_MS;
		let task = started;
		while (task.state !== "done") {
			if (task.state === "error" || task.state === "cancelled") {
				throw new Error(
					`OVH VPS ${serviceName}: task ${task.id} ${task.state}`
				);
			}
			if (this.clock.now() >= deadline || ctx.signal.aborted) {
				throw new Error(
					`OVH VPS ${serviceName}: task ${task.id} took too long`
				);
			}
			await this.clock.sleep(POLL_MS, ctx.signal);
			task = await this.options.api.task(serviceName, task.id);
		}
	}

	/** Stores the order's fields on the server's host (and the job's snapshot). */
	private async save(
		ctx: DriverContext,
		patch: Partial<GameServerOvhVps>
	): Promise<GameServerOvhVps> {
		const host = ctx.server.host as GameServerHost;
		const ovhVps = { ...host.ovhVps, ...patch } as GameServerOvhVps;
		const next = { ...host, ovhVps };
		await ctx.updateServer({ host: next });
		Object.assign(ctx.server, { host: next });
		return ovhVps;
	}

	private async awaitAgent(ctx: DriverContext): Promise<void> {
		const timeoutMs = this.options.agentConnectTimeoutMs ?? AGENT_TIMEOUT_MS;
		ctx.log("Waiting for the agent to connect...");
		if (await ctx.waitForAgent(timeoutMs)) {
			ctx.log("Agent connected.");
			return;
		}
		throw new Error("The OVH VPS is up but its agent never connected");
	}
}
