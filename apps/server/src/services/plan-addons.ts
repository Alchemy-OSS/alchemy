import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_MEMORY_STEP_GB,
	EXTRA_SERVERS_ADDON_ID,
	extraMemoryHourlyCentsPerGb,
	extraMemoryMaxGb,
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	MAX_EXTRA_SERVERS,
	type PlanAddonId,
	type PlanAddonRefusal,
	type PlanAddons,
	type PlanAddonsApplyInput,
	type PlanAddonsApplyResult,
	type PlanAddonsDto,
	type PlanAddonsInput,
	type PlanAddonsQuote,
	planAddonsMonthlyCents,
	planAddonsRefusal,
} from "@alchemy/shared/plan-addons";
import { LOCATIONS, PLANS, type Plan } from "@alchemy/shared/plans";

import type { PlanAddonPayments } from "../billing/plan-addon-polar";
import {
	ApiHttpError,
	badRequest,
	conflict,
	serviceUnavailable,
} from "../lib/errors";
import { assertStartsAllowed, type StartsSwitch } from "../lib/starts-paused";
import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "./activity";
import { type PlanAddonsBilling, quotePlanAddons } from "./plan-addons-quote";
import { restartForPlanAddons } from "./plan-addons-stack";
import { type PlanAddonsStore, readPlanAddons } from "./plan-addons-store";
import { assertPlanRestartAllowed, PLAN_CHANGEABLE } from "./plan-change";
import type { ServerStore } from "./server-store";

/** Jobs that must not overlap a restart of the stack. */
const BLOCKING_JOBS = [
	"deploy",
	"redeploy",
	"wake",
	"hibernate",
	"destroy",
] as const;

export interface PlanAddonsServiceDeps {
	/**
	 * Refuses (409 `capacity_unavailable`, `sale_paused`, ...) when the
	 * server's region has no room for one more server of its plan: checked
	 * when a change adds extra servers, before any quote or payment.
	 */
	assertRoom?: (server: GameServerDoc) => Promise<void>;
	/** Deletes one extra server (the delete flow of a server). */
	deleteExtraServer: (serverId: string, userId: string) => Promise<void>;
	now?: () => Date;
	/**
	 * Whether the platform sells the add-on for this server
	 * (`planAddonOffered`); absent: every add-on is sold.
	 */
	offered?: (addonId: PlanAddonId, server: GameServerDoc) => boolean;
	/** Null without Polar: only billing-off and hourly changes work. */
	payments: PlanAddonPayments | null;
	platformMode: BillingMode;
	queue: Pick<JobQueue, "enqueue" | "hasPendingJob">;
	record?: typeof logActivity;
	/** Updates the server record (desired state of a restart). */
	serverStore: Pick<ServerStore, "update">;
	startsPaused: StartsSwitch;
	store: PlanAddonsStore;
}

/** Who pays: the caller of an apply (for the checkout). */
export interface PlanAddonsCaller {
	email: string;
	id: string;
	name?: string | null;
}

function planOf(server: Pick<GameServerDoc, "planId">): Plan {
	const plan = PLANS[server.planId];
	if (!plan) {
		throw badRequest("Unknown plan");
	}
	return plan;
}

/**
 * Plan add-ons of a server: its state, the quote of a change and the
 * change itself. The money rules are in `@alchemy/shared/plan-addons` and
 * `plan-addons-quote.ts`; this class loads, validates, pays (through
 * {@link PlanAddonPayments}) and applies.
 */
export class PlanAddonsService {
	private readonly deps: PlanAddonsServiceDeps;

	constructor(deps: PlanAddonsServiceDeps) {
		this.deps = deps;
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	private billing(server: GameServerDoc): PlanAddonsBilling {
		if (this.deps.platformMode === "disabled") {
			return "free";
		}
		const mode = server.billing?.mode;
		return mode === "subscription" || mode === "usage" ? mode : "free";
	}

	private current(server: GameServerDoc): PlanAddons {
		const stored = readPlanAddons(server.planAddons);
		return {
			extraMemoryGb: stored.extraMemoryGb,
			extraServers: stored.extraServers,
		};
	}

	private offered(addonId: PlanAddonId, server: GameServerDoc): boolean {
		return this.deps.offered?.(addonId, server) ?? true;
	}

	private refusal(
		server: GameServerDoc,
		target: PlanAddons,
		current = this.current(server)
	): PlanAddonRefusal | null {
		return (
			this.rulesRefusal(server, target, current) ??
			this.notOffered(server, target, current)
		);
	}

	/** An add-on the platform cannot charge for this server is not sold. */
	private notOffered(
		server: GameServerDoc,
		target: PlanAddons,
		current: PlanAddons
	): PlanAddonRefusal | null {
		if (
			target.extraMemoryGb > current.extraMemoryGb &&
			!this.offered(EXTRA_MEMORY_ADDON_ID, server)
		) {
			return {
				code: "plan_addon_not_offered",
				message: "Extra memory is not sold on this platform",
			};
		}
		if (
			target.extraServers > current.extraServers &&
			!this.offered(EXTRA_SERVERS_ADDON_ID, server)
		) {
			return {
				code: "plan_addon_not_offered",
				message: `Extra servers are not sold for the ${planOf(server).name} plan in ${LOCATIONS[server.location].city}`,
			};
		}
		return null;
	}

	private rulesRefusal(
		server: GameServerDoc,
		target: PlanAddons,
		current: PlanAddons
	) {
		return planAddonsRefusal({
			current,
			isExtraServer: Boolean(server.extraServerOf),
			location: server.location,
			plan: planOf(server),
			platformMode: this.deps.platformMode,
			serverMode: server.billing?.mode ?? "free",
			target,
			trial: server.trial?.active === true,
		});
	}

	/** `GET /plan-addons`. */
	async state(server: GameServerDoc): Promise<PlanAddonsDto> {
		const serverId = server._id.toString();
		const [stored, extra] = await Promise.all([
			this.deps.store.get(serverId),
			this.deps.store.extraServers(serverId),
		]);
		const plan = planOf(server);
		const current = {
			extraMemoryGb: stored.extraMemoryGb,
			extraServers: stored.extraServers,
		};
		const billing = this.billing(server);
		const memoryRefusal = this.refusal(
			server,
			{
				...current,
				extraMemoryGb: current.extraMemoryGb + EXTRA_MEMORY_STEP_GB,
			},
			current
		);
		const serversRefusal = this.refusal(
			server,
			{ ...current, extraServers: current.extraServers + 1 },
			current
		);
		return {
			billing: billing === "free" ? "none" : billing,
			extraMemory: {
				available: memoryRefusal === null,
				gb: stored.extraMemoryGb,
				hourlyCentsPerGb: extraMemoryHourlyCentsPerGb(),
				maxGb: extraMemoryMaxGb(plan, server.location),
				monthlyCentsPerGb: extraMemoryMonthlyCentsPerGb(),
				offered: this.offered(EXTRA_MEMORY_ADDON_ID, server),
				periodEnd: stored.memoryPeriodEnd?.toISOString() ?? null,
				stepGb: EXTRA_MEMORY_STEP_GB,
				unavailableReason: memoryRefusal?.message ?? null,
			},
			extraServerOf: server.extraServerOf ?? null,
			extraServers: {
				available: serversRefusal === null,
				count: stored.extraServers,
				max: MAX_EXTRA_SERVERS,
				monthlyCentsEach: extraServerMonthlyCents(plan, server.location),
				offered: this.offered(EXTRA_SERVERS_ADDON_ID, server),
				periodEnd: stored.serversPeriodEnd?.toISOString() ?? null,
				servers: extra,
				unavailableReason: serversRefusal?.message ?? null,
			},
			monthlyCents:
				billing === "free"
					? 0
					: planAddonsMonthlyCents(plan, server.location, current),
			pendingCheckout:
				stored.memoryCheckoutId !== null || stored.serversCheckoutId !== null,
		};
	}

	private async quoteFor(
		server: GameServerDoc,
		input: PlanAddonsInput
	): Promise<{ quote: PlanAddonsQuote; removals: string[] }> {
		const stored = await this.deps.store.get(server._id.toString());
		const current = {
			extraMemoryGb: stored.extraMemoryGb,
			extraServers: stored.extraServers,
		};
		const target = {
			extraMemoryGb: input.extraMemoryGb,
			extraServers: input.extraServers,
		};
		const refusal = this.refusal(server, target, current);
		if (refusal) {
			throw new ApiHttpError(409, refusal.code, refusal.message);
		}
		const removals = await this.removals(
			server,
			current,
			target,
			input.removeServerIds
		);
		if (target.extraServers > current.extraServers) {
			// Room in the region first: nothing is quoted or charged without it.
			await this.deps.assertRoom?.(server);
		}
		const quote = quotePlanAddons({
			after: target,
			before: current,
			billing: this.billing(server),
			location: server.location,
			memoryPeriodEnd: stored.memoryPeriodEnd,
			memorySubscribed: stored.memorySubscriptionId !== null,
			now: this.now(),
			plan: planOf(server),
			serversPeriodEnd: stored.serversPeriodEnd,
			serversSubscribed: stored.serversSubscriptionId !== null,
		});
		return { quote, removals };
	}

	/**
	 * The extra servers a lower count deletes: exactly as many as the
	 * count leaves over, each one of this server's own. A change that lowers
	 * nothing deletes none: suspended servers of a lapsed payment stay.
	 */
	private async removals(
		server: GameServerDoc,
		current: PlanAddons,
		target: PlanAddons,
		ids: readonly string[] | undefined
	): Promise<string[]> {
		const named = [...new Set(ids ?? [])];
		if (named.length === 0 && target.extraServers >= current.extraServers) {
			return [];
		}
		const extra = await this.deps.store.extraServers(server._id.toString());
		const surplus = Math.max(0, extra.length - target.extraServers);
		if (named.length !== surplus) {
			if (surplus === 0 && named.length === 0) {
				return [];
			}
			throw badRequest(
				surplus === 0
					? "No extra server has to be deleted for this change"
					: `Choose the ${surplus} extra server${surplus === 1 ? "" : "s"} to delete (removeServerIds)`
			);
		}
		const known = new Set(extra.map((row) => row.id));
		if (!named.every((id) => known.has(id))) {
			throw badRequest("removeServerIds must be extra servers of this server");
		}
		return named;
	}

	/** `POST /plan-addons/quote`: what the change costs, nothing is changed. */
	async quote(
		server: GameServerDoc,
		input: PlanAddonsInput
	): Promise<PlanAddonsQuote> {
		return (await this.quoteFor(server, input)).quote;
	}

	private async assertCanChange(
		server: GameServerDoc,
		memoryChanges: boolean
	): Promise<void> {
		const serverId = server._id.toString();
		if (
			server.desiredState === "deleted" ||
			!PLAN_CHANGEABLE.has(server.status)
		) {
			throw conflict(
				`Plan add-ons cannot be changed while the server is ${server.status}`,
				"invalid_state"
			);
		}
		if (await this.deps.queue.hasPendingJob(serverId, [...BLOCKING_JOBS])) {
			throw conflict(
				"Wait for the running infrastructure job to finish, then retry",
				"invalid_state"
			);
		}
		if (memoryChanges) {
			// Extra memory restarts a running server: refused while starts are paused.
			assertPlanRestartAllowed(this.deps.startsPaused, server);
		}
	}

	/** `PUT /plan-addons`: pay (when needed) and apply the change. */
	async apply(
		server: GameServerDoc,
		input: PlanAddonsApplyInput,
		caller: PlanAddonsCaller
	): Promise<PlanAddonsApplyResult> {
		const parsed = {
			extraMemoryGb: input.extraMemoryGb,
			extraServers: input.extraServers,
			removeServerIds: input.removeServerIds ?? [],
		};
		const { quote, removals } = await this.quoteFor(server, parsed);
		if (input.acceptedDueNowCents !== quote.dueNowCents) {
			throw new ApiHttpError(
				409,
				"quote_changed",
				"The price changed. Check the new amount and confirm again.",
				{ dueNowCents: quote.dueNowCents }
			);
		}
		const [memory, servers] = quote.lines;
		if (!(memory && servers)) {
			throw badRequest("Nothing to change");
		}
		if (memory.kind === "none" && servers.kind === "none") {
			return { checkoutUrl: null, state: await this.state(server) };
		}
		if (memory.kind === "checkout" && servers.kind === "checkout") {
			throw conflict(
				"Buy extra memory and extra servers one at a time",
				"plan_addon_one_checkout"
			);
		}
		if (servers.afterQuantity > servers.beforeQuantity) {
			// Starts paused: no extra server is sold that could not be created.
			assertStartsAllowed(this.deps.startsPaused);
		}
		await this.assertCanChange(server, memory.kind !== "none");
		const serverId = server._id.toString();
		const checkoutUrl = await this.settle(server, quote, caller);
		await this.save(server, quote);
		for (const id of removals) {
			await this.deps.deleteExtraServer(id, caller.id);
		}
		await (this.deps.record ?? logActivity)({
			message: `Plan add-ons changed: ${input.extraMemoryGb} GB extra memory, ${input.extraServers} extra servers`,
			metadata: { dueNowCents: quote.dueNowCents, lines: quote.lines },
			serverId,
			type: "server.plan_addons",
			userId: caller.id,
		});
		if (memory.kind !== "none" && memory.kind !== "checkout") {
			await restartForPlanAddons(
				{ queue: this.deps.queue, store: this.deps.serverStore },
				server
			);
		}
		return { checkoutUrl, state: await this.state(server) };
	}

	/** Move the money first: a failure leaves the server as it was. */
	private async settle(
		server: GameServerDoc,
		quote: PlanAddonsQuote,
		caller: PlanAddonsCaller
	): Promise<string | null> {
		const serverId = server._id.toString();
		const stored = await this.deps.store.get(serverId);
		let checkoutUrl: string | null = null;
		const { payments } = this.deps;
		const pay = () => {
			if (!payments) {
				throw serviceUnavailable(
					"Billing is not configured",
					"billing_not_configured"
				);
			}
			return payments;
		};
		const raises = quote.after.monthlyCents > quote.before.monthlyCents;
		if (raises || quote.lines.some((line) => line.kind === "checkout")) {
			// Before any seat change, so a refusal leaves everything as it was.
			await payments?.assertCanBuy(caller.id);
		}
		for (const line of quote.lines) {
			const isMemory = line.addonId === EXTRA_MEMORY_ADDON_ID;
			const subscriptionId = isMemory
				? stored.memorySubscriptionId
				: stored.serversSubscriptionId;
			if (line.kind === "checkout") {
				const checkout = await pay().checkout({
					addonId: line.addonId,
					quantity: line.afterQuantity,
					server,
					user: caller,
				});
				checkoutUrl = checkout.url;
				await this.deps.store.patch(
					serverId,
					isMemory
						? {
								memoryCheckoutId: checkout.id,
								memoryPendingGb: line.afterQuantity,
							}
						: {
								serversCheckoutId: checkout.id,
								serversPendingCount: line.afterQuantity,
							}
				);
			} else if (line.kind === "next_invoice" && subscriptionId) {
				await pay().setSeats(subscriptionId, line.afterQuantity);
			} else if (line.kind === "refund" && subscriptionId) {
				await pay().end(subscriptionId, Math.max(0, -line.dueNowCents));
			}
		}
		return checkoutUrl;
	}

	/** Store the new counts of every line that is not waiting for a checkout. */
	private async save(
		server: GameServerDoc,
		quote: PlanAddonsQuote
	): Promise<void> {
		const serverId = server._id.toString();
		for (const line of quote.lines) {
			if (line.kind === "none" || line.kind === "checkout") {
				continue;
			}
			const memory = line.addonId === EXTRA_MEMORY_ADDON_ID;
			const ends = line.kind === "refund";
			if (memory) {
				await this.deps.store.patch(serverId, {
					extraMemoryGb: line.afterQuantity,
					...(ends
						? { memoryPeriodEnd: null, memorySubscriptionId: null }
						: {}),
				});
			} else {
				await this.deps.store.patch(serverId, {
					extraServers: line.afterQuantity,
					...(ends
						? { serversPeriodEnd: null, serversSubscriptionId: null }
						: {}),
				});
			}
		}
	}
}
