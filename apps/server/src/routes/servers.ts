import {
	serverStaticIp,
	toJobDetailDto,
	toJobSummaryDto,
} from "@alchemy/db/dto";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	mergeVariables,
	validateVariables,
} from "@alchemy/db/variables";
import {
	AcceptEulaInputSchema,
	ChangePlanInputSchema,
	CreateServerInputSchema,
	PowerActionSchema,
	UpdateServerInputSchema,
} from "@alchemy/shared/api";
import { type GameDefinition, getGame } from "@alchemy/shared/games";
import {
	JAVA_RUNTIME_VARIABLE,
	javaRuntimeIssue,
} from "@alchemy/shared/java-runtime";
import { hasPermission, type ServerAccess } from "@alchemy/shared/permissions";
import {
	getPlan,
	isLocationOpen,
	LOCATIONS,
	type Plan,
	planAvailableIn,
	planSupportsGame,
	STATIC_IP_ADDON,
	serverLimits,
	TRIAL,
} from "@alchemy/shared/plans";
import { formatExtraPortsEnv, validateExtraPorts } from "@alchemy/shared/ports";
import { Hono } from "hono";
import { z } from "zod";
import { type AddonHandler, type AddonUpdate, addonHandler } from "../addons";
import { addonPlanTypeUnavailable, planCharge } from "../addons/plan-billing";
import { staticIpHandler } from "../addons/static-ip";
import { applyRuntimeConfig } from "../lib/apply-config";
import { clientIp } from "../lib/client-ip";
import {
	ApiHttpError,
	badRequest,
	conflict,
	forbidden,
	notFound,
	tooManyRequests,
} from "../lib/errors";
import {
	assertConsoleInput,
	assertTemplateGameAllowed,
	serverVisibleToClient,
	wakeUnsupported,
} from "../lib/game-rules";
import { extendRequestTimeout } from "../lib/request-timeout";
import { generateSlug } from "../lib/slug";
import { readJson, readQuery } from "../lib/validate";
import {
	assertAddonOnSale,
	assertPlanChangeOnSale,
} from "../price-watch/sale-guard";
import type { JobQueue } from "../provisioner/queue";
import {
	assertAccountScope,
	listScopedServers,
	missingPermissionMessage,
	serverFor,
} from "../services/access";
import { assertConsent } from "../services/account-state";
import { listActivity, logActivity } from "../services/activity";
import { subdomainAvailability } from "../services/domains";
import { queueNetworkRedeploy } from "../services/network";
import {
	assertPlanChangeValid,
	changeServerPlan,
} from "../services/plan-change";
import {
	performPower,
	queueHibernate,
	queueWake,
	STUCK_STARTING,
} from "../services/power";
import { requestServerDeletion } from "../services/server-delete";
import { planServerGroup } from "../services/server-group";
import {
	assertCanSell,
	assertEulaAccepted,
	assertStaticIpAllowed,
	capacityUnavailable,
	eulaRequired,
	planNotSellable,
	staticIpRequired,
	staticIpUnavailable,
} from "../services/server-rules";
import { requireUser } from "../services/session";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

const REDEPLOYABLE = new Set(["active", "installing", "unreachable", "error"]);
const MAX_SLUG_ATTEMPTS = 5;
/** Variable groups a member with only `mods` may edit (workshop maps, modpacks). */
const MOD_VARIABLE_GROUPS = new Set<string>(["workshop", "modpack"]);

/**
 * Whether an auto-wake flip must re-apply the hibernated stack. A hibernate
 * that is already running snapshotted the old setting, so one re-apply is
 * queued behind it (the queue runs one job per server at a time); never
 * behind a queued job (a queued wake / redeploy would be re-hibernated, a
 * queued hibernate reads the fresh setting itself).
 */
export async function needsAutoWakeReapply(
	queue: Pick<JobQueue, "hasPendingJob" | "hasQueuedJob">,
	server: Pick<GameServerDoc, "_id" | "status">
): Promise<boolean> {
	const serverId = server._id.toString();
	if (server.status === "hibernated") {
		return !(await queue.hasPendingJob(serverId));
	}
	if (server.status !== "hibernating") {
		return false;
	}
	return (
		(await queue.hasPendingJob(serverId, ["hibernate"])) &&
		!(await queue.hasQueuedJob(serverId))
	);
}

export function createServerRoutes(deps: AppDeps) {
	const { billing, bus, config, hub, queue, store } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	/** Owned servers plus servers shared with the user (F5), newest first. */
	app.get("/", async (c) => {
		const servers = await listScopedServers(
			c.var.user.id,
			c.var.principal?.scope
		);
		return c.json({
			// More games: a client without `games-v8` gets no server of a
			// game it cannot parse (it would reject the whole list).
			servers: servers
				.filter(({ server }) => serverVisibleToClient(server))
				.map(({ access, server }) => store.toDto(server, access)),
		});
	});

	app.post("/", async (c) => {
		const { user } = c.var;
		assertAccountScope(c.var.principal?.scope, "create servers");
		const input = await readJson(c, CreateServerInputSchema);
		// v5 B6: creating (and paying for) servers needs the current terms.
		// The consent and the server count are read at once; the consent
		// refusal still comes first.
		const [, count] = await Promise.all([
			assertConsent(user.id),
			GameServer.countDocuments({
				status: { $ne: "deleted" },
				userId: user.id,
			}).exec(),
		]);
		const { game, plan } = resolveCreateInput(input, billing, config);
		if (count >= config.maxServersPerUser) {
			throw forbidden(
				`You can have at most ${config.maxServersPerUser} servers`
			);
		}
		// v5 B2: the Static IP add-on is opt-in (never on trials).
		const staticIp = !input.trial && input.staticIp === true;
		// v5 B1/B3/B5: sellable, open, in stock and below the account limits,
		// all before any Polar call.
		await assertCanSell(deps, {
			location: input.location,
			plan,
			staticIp,
		});
		const { fields, paid } = newServerFields(
			input,
			game,
			plan,
			user.id,
			billing
		);
		const server = await createServerDoc(
			deps,
			input,
			user,
			clientIp(c),
			fields
		);
		deps.capacity.invalidate();
		const serverId = server._id.toString();
		if (!paid) {
			// The activity first: the deploy job starts at once and logs its own.
			await logCreated(server, game, plan, input, user.id);
			await queue.enqueue(serverId, "deploy");
			return c.json({ checkoutUrl: null, server: store.toDto(server) }, 201);
		}
		try {
			// The activity is written while Polar makes the checkout.
			const [checkout] = await Promise.all([
				billing.createCheckout(server, {
					email: user.email,
					id: user.id,
					name: user.name,
				}),
				logCreated(server, game, plan, input, user.id),
			]);
			server.billing.checkoutId = checkout.id;
			await server.save();
			return c.json(
				{ checkoutUrl: checkout.url, server: store.toDto(server) },
				201
			);
		} catch (error) {
			await GameServer.deleteOne({ _id: server._id }).exec();
			throw error;
		}
	});

	app.get("/:id", async (c) => {
		const { access, server } = await serverFor(c, null);
		return c.json(store.toDto(server, access));
	});

	app.patch("/:id", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, null);
		const input = await readJson(c, UpdateServerInputSchema);
		const game = getGame(server.gameId);
		if (!game) {
			throw badRequest("Unknown game");
		}
		assertCanUpdate(access, game, input);
		// v5 B2: PATCH { staticIp } switches the Static IP add-on.
		const addonSwitch =
			input.staticIp === undefined
				? null
				: { enabled: input.staticIp, handler: staticIpHandler };
		const updated = await updateServer(deps, {
			addonSwitch,
			game,
			input,
			server,
			serverId,
			user,
		});
		return c.json(store.toDto(updated, access));
	});

	/**
	 * Switch an add-on (`@alchemy/shared/addons`) on or off [settings + the
	 * add-on's permission]. Same pipeline, rules and answers as PATCH
	 * { staticIp } for `static-ip`; 404 for an add-on the catalog lacks.
	 */
	const switchAddon = async (
		c: Parameters<typeof serverFor>[0],
		addonId: string,
		user: { email: string; id: string; name: string },
		enabled: boolean
	) => {
		const { access, server, serverId } = await serverFor(c, null);
		const handler = addonHandler(addonId);
		if (!handler) {
			throw notFound("Unknown add-on");
		}
		assertCanSwitchAddon(access, handler);
		if (enabled && !handler.isOn(server)) {
			handler.assertAvailable(server, config);
		}
		const game = getGame(server.gameId);
		if (!game) {
			throw badRequest("Unknown game");
		}
		const updated = await updateServer(deps, {
			addonSwitch: { enabled, handler },
			game,
			input: {},
			server,
			serverId,
			user,
		});
		return store.toDto(updated, access);
	};
	app.post("/:id/addons/:addonId", async (c) =>
		c.json(await switchAddon(c, c.req.param("addonId"), c.var.user, true))
	);
	app.delete("/:id/addons/:addonId", async (c) =>
		c.json(await switchAddon(c, c.req.param("addonId"), c.var.user, false))
	);

	/** v5 B7: accept the game's EULA [power]; a running agent gets EULA=TRUE. */
	app.post("/:id/eula", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "power");
		await readJson(c, AcceptEulaInputSchema);
		const game = getGame(server.gameId);
		if (!game?.eula) {
			throw badRequest("This game has no EULA to accept");
		}
		if (server.eula?.acceptedAt) {
			return c.json(store.toDto(server, access));
		}
		const updated =
			(await store.update(serverId, {
				$set: { eula: { acceptedAt: new Date(), acceptedBy: user.id } },
			})) ?? server;
		await logActivity({
			message: `${game.eula.name} accepted`,
			metadata: { url: game.eula.url },
			serverId,
			type: "server.eula_accepted",
			userId: user.id,
		});
		if (hub.isConnected(serverId)) {
			// No restart: the agent starts a game it held back for the EULA.
			await applyRuntimeConfig(deps, updated, { restart: false }).catch(
				() => undefined
			);
		}
		return c.json(store.toDto(updated, access));
	});

	app.delete("/:id", async (c) => {
		const { user } = c.var;
		const { access, server } = await serverFor(c, "delete");
		const deleted = await requestServerDeletion(deps, server, user.id);
		return c.json(store.toDto(deleted, access));
	});

	app.post("/:id/power", async (c) => {
		const { user } = c.var;
		const { server } = await serverFor(c, "power");
		const { action } = await readJson(
			c,
			z.object({ action: PowerActionSchema })
		);
		const result = await performPower(deps, server, action, user.id);
		return c.json(result, result.queued ? 202 : 200);
	});

	app.post("/:id/hibernate", async (c) => {
		const { user } = c.var;
		const { access, server } = await serverFor(c, "power");
		const { server: updated } = await queueHibernate(deps, server, user.id);
		return c.json(store.toDto(updated, access));
	});

	app.post("/:id/wake", async (c) => {
		const { user } = c.var;
		const { access, server } = await serverFor(c, "power");
		if (["waking", "active", "installing"].includes(server.status)) {
			return c.json(store.toDto(server, access));
		}
		// v5 B7: a user start needs the game's EULA accepted.
		assertEulaAccepted(server);
		const updated = await queueWake(deps, server, user.id);
		return c.json(store.toDto(updated, access));
	});

	/** Additive: re-run the infrastructure deploy (e.g. after an infra/agent update). */
	app.post("/:id/redeploy", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "power");
		assertEulaAccepted(server);
		const stuck =
			STUCK_STARTING.has(server.status) &&
			!(await queue.hasPendingJob(serverId));
		if (
			!(REDEPLOYABLE.has(server.status) || stuck) ||
			server.desiredState !== "running"
		) {
			throw conflict(
				`Cannot redeploy a server that is ${server.status}`,
				"invalid_state"
			);
		}
		await queue.enqueue(serverId, "redeploy");
		await logActivity({
			message: "Redeploy requested",
			serverId,
			type: "server.redeploy",
			userId: user.id,
		});
		const updated = await store.update(serverId, {
			$set: { statusMessage: "Redeploy queued" },
		});
		return c.json(store.toDto(updated ?? server, access));
	});

	app.post("/:id/reinstall", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "power");
		assertEulaAccepted(server);
		const { wipeData } = await readJson(
			c,
			z.object({ wipeData: z.boolean().default(false) })
		);
		extendRequestTimeout(c, rpcTimeoutFor("game.reinstall"));
		await hub.call(serverId, "game.reinstall", { wipeData });
		await logActivity({
			message: wipeData ? "Reinstalled game (data wiped)" : "Reinstalled game",
			metadata: { wipeData },
			serverId,
			type: "server.reinstall",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	app.post("/:id/command", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "console.write");
		const { command } = await readJson(
			c,
			z.object({ command: z.string().trim().min(1).max(4096) })
		);
		assertConsoleInput(server.gameId);
		const wait = deps.limits.commands.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		await hub.call(serverId, "console.command", { command });
		return c.json({ ok: true });
	});

	app.get("/:id/console", async (c) => {
		const { serverId } = await serverFor(c, "console.read");
		const { lines } = readQuery(
			c,
			z.object({ lines: z.coerce.number().int().min(1).max(5000).default(500) })
		);
		const cached = bus.consoleTail(serverId, lines);
		if (cached.length >= lines || !hub.isConnected(serverId)) {
			return c.json({ lines: cached });
		}
		try {
			const history = await hub.call(serverId, "console.history", { lines });
			return c.json({ lines: history.lines });
		} catch {
			return c.json({ lines: cached });
		}
	});

	app.get("/:id/stats", async (c) => {
		const { server, serverId } = await serverFor(c, "console.read");
		if (hub.isConnected(serverId)) {
			try {
				const status = await hub.call(
					serverId,
					"status.get",
					{},
					{ timeoutMs: 10_000 }
				);
				return c.json({
					state: status.state,
					stats: status.stats ?? bus.getStats(serverId),
				});
			} catch {
				// Fall back to the cache below.
			}
		}
		return c.json({
			state: server.powerState ?? "stopped",
			stats: bus.getStats(serverId),
		});
	});

	/** v3 H7/H8: summaries (no raw log) for every member; the tail for `settings`. */
	app.get("/:id/jobs", async (c) => {
		const { access, serverId } = await serverFor(c, null);
		const jobs = await queue.list(serverId, 20);
		const includeLogTail = hasPermission(access, "settings");
		return c.json({
			jobs: jobs.map((job) => toJobSummaryDto(job, { includeLogTail })),
		});
	});

	/** v3 H7: one job with its full (redacted) provisioning log [settings]. */
	app.get("/:id/jobs/:jobId", async (c) => {
		const { serverId } = await serverFor(c, "settings");
		const job = await queue.findForServer(serverId, c.req.param("jobId"));
		if (!job) {
			throw notFound("Job not found");
		}
		return c.json(toJobDetailDto(job));
	});

	/** Additive: activity feed (with the acting user resolved, F5). */
	app.get("/:id/activity", async (c) => {
		const { access, serverId } = await serverFor(c, null);
		const { limit } = readQuery(
			c,
			z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) })
		);
		// v6 L8: IP and user agent only for the owner and the actor themselves.
		return c.json({
			activity: await listActivity(serverId, limit, {
				isOwner: access.role === "owner",
				userId: c.var.user.id,
			}),
		});
	});

	/** F6: change the plan (billing + hibernate/wake onto the new server type). */
	app.post("/:id/plan", async (c) => {
		const { user } = c.var;
		const { access, server: current } = await serverFor(c, "billing");
		const { extraStorageGb, planId } = await readJson(c, ChangePlanInputSchema);
		// v5 B6: a plan change changes what the owner pays.
		await assertConsent(user.id);
		// The price watch paused new sales of the target plan in this zone.
		assertPlanChangeOnSale(current, planId);
		await assertPlanInStock(deps, current, planId);
		let server = current;
		if (server.trial?.active) {
			// Validate before charging or ending the trial: a change that
			// cannot apply (e.g. Spark to Spark) must not end the trial.
			assertPlanChangeValid(server, planId);
			// v4 F10: upgrading ends the trial. With billing enabled (subscription
			// or usage) the owner pays first, as a paid create does; the webhook
			// ends the trial, applies the plan and switches the billing mode
			// (402 + checkout). Only without billing does the upgrade apply now.
			if (billing.enabled) {
				const checkout = await startTrialUpgradeCheckout(
					deps,
					server,
					planId,
					user
				);
				throw new ApiHttpError(
					402,
					"checkout_required",
					"Complete the checkout to upgrade from the free trial",
					{ checkoutUrl: checkout.url, planId }
				);
			}
			server = await deps.trial.endTrial(server);
		}
		const result = await changeServerPlan(deps, server, planId, user.id, {
			extraStorageGb,
		});
		return c.json({
			apply: result.apply,
			billingUpdated: result.billingUpdated,
			server: store.toDto(result.server, access),
		});
	});

	/** F7c: reopen (or refresh) the Polar checkout of an unpaid server. */
	app.post("/:id/checkout", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "billing");
		if (!billing.enabled) {
			throw conflict("Billing is disabled", "billing_disabled");
		}
		if (server.status !== "pending_payment") {
			throw conflict(
				"Only servers waiting for their first payment have a checkout",
				"invalid_state"
			);
		}
		await assertConsent(user.id);
		const plan = getPlan(server.planId);
		if (plan) {
			// v5 B1/B3: the plan may have been retired or sold out meanwhile.
			await assertCanSell(deps, {
				location: server.location,
				plan,
				staticIp: false,
			});
		}
		const wait = deps.limits.checkout.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const checkout = await billing.reopenCheckout(server, {
			email: user.email,
			id: user.id,
			name: user.name,
		});
		const fresh = (await store.findById(serverId)) ?? server;
		return c.json({
			checkoutUrl: checkout.url,
			server: store.toDto(fresh, access),
		});
	});

	return app;
}

/**
 * v5 B3: a plan change boots the target's server type in the server's
 * location; refuse it (409 `capacity_unavailable`) while that is sold out.
 * Unknown or non-sellable targets are left to `validatePlanChange`.
 */
async function assertPlanInStock(
	deps: AppDeps,
	server: GameServerDoc,
	planId: string
): Promise<void> {
	const target = getPlan(planId);
	if (!(target?.sellable && target.id !== server.planId)) {
		return;
	}
	if (
		planAvailableIn(target, server.location) &&
		!(await deps.availability.inStock(target.id, server.location))
	) {
		throw capacityUnavailable({
			location: server.location,
			planId: target.id,
			reason: "sold_out",
		});
	}
}

/**
 * Checkout for upgrading a trial server (subscription billing): remembers
 * the target plan; `BillingService.markPaid` ends the trial and applies it.
 */
async function startTrialUpgradeCheckout(
	deps: AppDeps,
	server: GameServerDoc,
	planId: string,
	user: { email: string; id: string; name: string }
): Promise<{ id: string; url: string }> {
	const target = getPlan(planId);
	const game = getGame(server.gameId);
	if (!(target && game && planSupportsGame(target, game))) {
		throw badRequest("That plan cannot run this game");
	}
	if (!planAvailableIn(target, server.location)) {
		throw badRequest(
			`The ${target.name} plan is not available in this location`
		);
	}
	// v5 B1/B3: no checkout for a retired, closed or sold-out plan.
	await assertCanSell(deps, {
		location: server.location,
		plan: target,
		skipCapacity: true,
		staticIp: false,
	});
	const checkout = await deps.billing.createCheckout(
		{ _id: server._id, planId: target.id, slug: server.slug },
		{ email: user.email, id: user.id, name: user.name }
	);
	await deps.store.update(server._id.toString(), {
		$set: {
			"billing.checkoutId": checkout.id,
			"trial.upgradePlanId": target.id,
		},
	});
	return checkout;
}

type CreateInput = z.infer<typeof CreateServerInputSchema>;
type UpdateInput = z.infer<typeof UpdateServerInputSchema>;

/**
 * PATCH needs `settings`; without it a member with `mods` may still change
 * the workshop / modpack variable groups (F4), and nothing else.
 */
export function assertCanUpdate(
	access: ServerAccess,
	game: GameDefinition,
	input: UpdateInput
): void {
	// v5 B2: the add-on changes what the owner pays.
	if (input.staticIp !== undefined) {
		assertCanSwitchAddon(access, staticIpHandler);
	}
	if (hasPermission(access, "settings")) {
		return;
	}
	const onlyVariables =
		input.name === undefined &&
		input.autoBackupOnSleep === undefined &&
		input.autoHibernate === undefined &&
		input.autoWake === undefined &&
		input.extraPorts === undefined &&
		input.group === undefined &&
		input.publicStatus === undefined &&
		input.sftpEnabled === undefined &&
		input.staticIp === undefined &&
		input.subdomain === undefined;
	const groups = new Map(game.variables.map((v) => [v.key, v.group]));
	const modKeysOnly = Object.keys(input.variables ?? {}).every((key) => {
		const group = groups.get(key);
		return group !== undefined && MOD_VARIABLE_GROUPS.has(group);
	});
	if (
		onlyVariables &&
		input.variables &&
		modKeysOnly &&
		hasPermission(access, "mods")
	) {
		return;
	}
	throw forbidden(missingPermissionMessage("settings"));
}

/**
 * Switching an add-on needs `settings` and the add-on's own permission
 * (`billing`: it changes what the owner pays), checked in that order.
 */
export function assertCanSwitchAddon(
	access: ServerAccess,
	handler: Pick<AddonHandler, "addon">
): void {
	for (const permission of ["settings", handler.addon.permission] as const) {
		if (!hasPermission(access, permission)) {
			throw forbidden(missingPermissionMessage(permission));
		}
	}
}

/**
 * The PATCH pipeline (also behind the add-on routes): the add-on switch
 * first (auto-wake below depends on it), then the other fields; saves,
 * logs and applies. Returns the server unchanged when nothing changes.
 */
async function updateServer(
	deps: AppDeps,
	request: {
		addonSwitch: { enabled: boolean; handler: AddonHandler } | null;
		game: GameDefinition;
		input: UpdateInput;
		server: GameServerDoc;
		serverId: string;
		user: { email: string; id: string; name: string };
	}
): Promise<GameServerDoc> {
	const { addonSwitch, game, input, server, serverId, user } = request;
	// The price watch paused new sales of the add-on (turning it off is fine).
	if (addonSwitch?.enabled && !addonSwitch.handler.isOn(server)) {
		assertAddonOnSale(addonSwitch.handler.addon);
	}
	const addon: AddonUpdate = addonSwitch
		? await addonSwitch.handler.plan(deps, server, addonSwitch.enabled, user)
		: {
				addonId: null,
				changes: [],
				disabled: false,
				on: false,
				set: {},
			};
	// Auto-wake depends on the Static IP after this request.
	const staticIp =
		addon.addonId === STATIC_IP_ADDON.id ? addon.on : serverStaticIp(server);
	const { changes, runtimeOnly, set, variablesChanged } = planServerUpdate(
		server,
		game,
		input,
		staticIp
	);
	changes.unshift(...addon.changes);
	Object.assign(set, addon.set);
	const network = await planNetworkUpdate(server, game, input, deps.config);
	await assertExtraPortsCapacity(deps, server, network);
	changes.push(...network.changes);
	Object.assign(set, network.set);
	if (changes.length === 0) {
		return server;
	}
	const updated = await saveServerUpdate(
		deps.store,
		serverId,
		set,
		network.unset,
		server
	);
	await logActivity({
		message: `Updated ${changes.join(", ")}`,
		metadata: { changed: changes },
		serverId,
		type: "server.updated",
		userId: user.id,
	});
	return await applyServerUpdate(deps, {
		addon,
		handler: addonSwitch?.handler ?? null,
		input,
		network,
		previous: server,
		runtimeOnly,
		updated,
		userId: user.id,
		variablesChanged,
	});
}

/** Validate game/plan/variables of a create request. */
export function resolveCreateInput(
	input: CreateInput,
	billing: AppDeps["billing"],
	config: AppDeps["config"]
) {
	const game = getGame(input.gameId);
	const plan = getPlan(input.planId);
	if (!(game && plan)) {
		throw badRequest("Unknown game or plan");
	}
	// Game templates: community template games are only created where the
	// simulated stack runs them (the driver refuses them again later).
	assertTemplateGameAllowed(game.id, config.provisionerDriver);
	// v5 B1: retired plans stay for existing servers only.
	if (!plan.sellable) {
		throw planNotSellable(plan);
	}
	// v5 M5: regions that are not open yet offer the waitlist.
	if (!isLocationOpen(input.location)) {
		throw capacityUnavailable({
			location: input.location,
			planId: plan.id,
			reason: "region_closed",
		});
	}
	if (!planSupportsGame(plan, game)) {
		throw badRequest(
			`The ${plan.name} plan does not have enough resources for ${game.name}`
		);
	}
	if (!planAvailableIn(plan, input.location)) {
		throw badRequest(
			`The ${plan.name} plan is not available in ${LOCATIONS[input.location].city}`
		);
	}
	// v5 B7: games with an EULA need it accepted explicitly.
	if (game.eula && input.acceptEula !== true) {
		throw eulaRequired(game, 400);
	}
	if (input.staticIp === true) {
		if (input.trial) {
			throw staticIpUnavailable("trial");
		}
		assertStaticIpAllowed({ trial: null }, config);
		// The price watch paused new sales of the add-on.
		assertAddonOnSale(STATIC_IP_ADDON);
		// The add-on goes on the new server's own bill; subscription billing
		// cannot carry it (no add-on has a checkout of its own).
		const serverMode = billing.mode === "disabled" ? "free" : billing.mode;
		if (planCharge(billing.mode, serverMode) === "refused") {
			throw addonPlanTypeUnavailable();
		}
	}
	const issues = validateVariables(game, input.variables);
	if (issues.length > 0) {
		throw badRequest("Invalid variables", issues);
	}
	// pt-java: no CurseForge modpack on Java 8 or 16 (javaRuntimeIssue).
	assertJavaRuntimeUsable(game, input.variables, input.variables);
	if (billing.enabled && !input.trial && !billing.productIdForPlan(plan.id)) {
		throw badRequest(
			`Plan "${plan.name}" is not available for purchase right now`
		);
	}
	return { game, plan };
}

/**
 * Fields of a new server (v4 F10 trials run free and auto-hibernate fast;
 * v5 B2 the Static IP add-on is opt-in, on the server's own bill; v5 B7
 * the EULA was accepted with the create).
 */
function newServerFields(
	input: CreateInput,
	game: GameDefinition,
	plan: Plan,
	userId: string,
	billing: AppDeps["billing"]
): { fields: NewServerFields; paid: boolean } {
	const staticIp = !input.trial && input.staticIp === true;
	const paid = billing.enabled && !input.trial;
	const fields: NewServerFields = {
		autoHibernate: input.trial
			? { enabled: true, idleMinutes: TRIAL.idleMinutes }
			: undefined,
		// More games: a game without a wake protocol never has auto-wake
		// (its static IP still works).
		autoWake: { enabled: staticIp && game.wakeOnConnect },
		billing: {
			mode: input.trial || billing.mode === "disabled" ? "free" : billing.mode,
		},
		desiredState: "running",
		...(game.eula
			? { eula: { acceptedAt: new Date(), acceptedBy: userId } }
			: {}),
		gameId: game.id,
		location: input.location,
		name: input.name,
		planId: plan.id,
		staticIp,
		status: paid ? "pending_payment" : "queued",
		statusMessage: paid ? "Waiting for payment" : "Queued for provisioning",
		userId,
		// v3 H1: RCON passwords are generated unless the user chose one.
		variables: fillGeneratedSecrets(
			game,
			mergeVariables(game.id, {}, input.variables)
		).variables,
	};
	return { fields, paid };
}

/** Activity of a create (and of the EULA accepted with it, v5 B7). */
async function logCreated(
	server: GameServerDoc,
	game: GameDefinition,
	plan: Plan,
	input: CreateInput,
	userId: string
): Promise<void> {
	const serverId = server._id.toString();
	await logActivity({
		message: `Server "${server.name}" created (${game.shortName}, ${input.trial ? "free trial" : plan.name}, ${input.location}${input.staticIp && !input.trial ? ", Static IP" : ""})`,
		serverId,
		type: "server.created",
		userId,
	});
	if (game.eula) {
		await logActivity({
			message: `${game.eula.name} accepted`,
			metadata: { url: game.eula.url },
			serverId,
			type: "server.eula_accepted",
			userId,
		});
	}
}

type NewServerFields = Parameters<typeof insertWithUniqueSlug>[0];

/**
 * Insert a new server; a trial (F10) is checked, its single slot reserved
 * before the insert and attached after it (released on failure).
 */
async function createServerDoc(
	deps: AppDeps,
	input: CreateInput,
	user: { email?: string | null; emailVerified?: boolean | null; id: string },
	remoteIp: string,
	fields: NewServerFields
): Promise<GameServerDoc> {
	if (!input.trial) {
		return await insertWithUniqueSlug(fields);
	}
	await deps.trial.assertCanCreate(user, input, remoteIp);
	const release = await deps.trial.claim(user, remoteIp);
	try {
		const server = await insertWithUniqueSlug({
			...fields,
			trial: await deps.trial.initialTrial(user.id),
		});
		await deps.trial.attach(user.id, server._id.toString());
		return server;
	} catch (error) {
		await release();
		throw error;
	}
}

/** Insert a server, retrying on (unlikely) slug collisions. */
async function insertWithUniqueSlug(
	fields: Omit<
		Partial<GameServerFields>,
		"autoHibernate" | "autoWake" | "billing" | "slug" | "variables"
	> & {
		autoHibernate?: GameServerFields["autoHibernate"] | undefined;
		autoWake: { enabled: boolean };
		billing: {
			mode: GameServerFields["billing"]["mode"];
		};
		gameId: GameServerFields["gameId"];
		variables: Record<string, string>;
	}
): Promise<GameServerDoc> {
	for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
		try {
			const { autoHibernate, ...rest } = fields;
			return await GameServer.create({
				...rest,
				...(autoHibernate ? { autoHibernate } : {}),
				slug: generateSlug(fields.gameId),
			});
		} catch (error) {
			if ((error as { code?: number }).code !== 11_000) {
				throw error;
			}
		}
	}
	throw conflict("Could not allocate a unique server address, please retry");
}

/**
 * Side effects of a saved PATCH: the add-on's subscription and activity
 * (v5 B2), runtime config, public status, the network redeploy and the
 * auto-wake re-apply of a hibernated stack.
 */
async function applyServerUpdate(
	deps: AppDeps,
	update: {
		addon: AddonUpdate;
		/** Handler of the switched add-on; null when none is switched. */
		handler: AddonHandler | null;
		input: UpdateInput;
		network: NetworkUpdate;
		previous: GameServerDoc;
		/** Only `runtime` group variables changed (no restart). */
		runtimeOnly?: boolean;
		updated: GameServerDoc;
		userId: string;
		variablesChanged: boolean;
	}
): Promise<GameServerDoc> {
	const { addon, handler, input, network, previous: server, userId } = update;
	let { updated } = update;
	const serverId = server._id.toString();
	const reason = [...addon.changes, ...network.changes].join(", ");
	let restart = false;
	if (handler && addon.changes.length > 0) {
		// v5 B2: a running server restarts (hibernate + wake) to move to or
		// off its Floating IP; the wake applies the network changes too.
		const applied = await handler.applyToStack(deps, updated, reason);
		restart = applied.apply === "restart";
		updated = applied.server;
	} else if (network.redeploy) {
		await queueNetworkRedeploy(deps, updated, reason);
	}
	if (handler) {
		await handler.afterSave(deps, addon, server, userId, restart);
	}
	if (update.variablesChanged && deps.hub.isConnected(serverId)) {
		// Only the Java runtime changed: it applies on the next start.
		await applyRuntimeConfig(
			deps,
			updated,
			update.runtimeOnly ? { restart: false } : {}
		);
	} else if (network.configChanged && deps.hub.isConnected(serverId)) {
		// Ports / SFTP: applied without a restart (ports on the next start).
		await applyRuntimeConfig(deps, updated, { restart: false });
	}
	if (
		input.publicStatus !== undefined ||
		updated.subdomain !== server.subdomain
	) {
		deps.bus.publishPublicStatusChange([server.subdomain, updated.subdomain]);
	}
	const autoWakeFlipped =
		(updated.autoWake?.enabled ?? false) !==
		(server.autoWake?.enabled ?? false);
	if (
		autoWakeFlipped &&
		addon.changes.length === 0 &&
		(await needsAutoWakeReapply(deps.queue, updated))
	) {
		// Re-apply the hibernated stack: moves the Floating IP to / from the waker.
		await deps.queue.enqueue(serverId, "hibernate", {
			context: { reason: "auto_wake_changed" },
		});
	}
	return updated;
}

/**
 * Whether a PATCH flips auto-wake. v5 B2: turning it on needs the Static
 * IP add-on (trials: never) and no operator quarantine (M4). More games:
 * 409 `wake_unsupported` for a game without `wakeOnConnect`.
 */
function planAutoWake(
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	staticIp: boolean
): boolean {
	// More games: refused even when nothing would change, so a client that
	// offers the switch by mistake gets a clear answer.
	if (input.autoWake?.enabled && !game.wakeOnConnect) {
		throw wakeUnsupported();
	}
	if (
		!input.autoWake ||
		input.autoWake.enabled === (server.autoWake?.enabled ?? false)
	) {
		return false;
	}
	if (!input.autoWake.enabled) {
		return true;
	}
	if (server.trial?.active) {
		throw staticIpUnavailable("trial");
	}
	if (!staticIp) {
		throw staticIpRequired();
	}
	if (server.quarantine) {
		throw conflict(
			"Wake-on-connect is paused for this server by the platform operator; contact support",
			"quarantined"
		);
	}
	return true;
}

/** Compute the `$set` for a PATCH (validating variables). */
export function planServerUpdate(
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	staticIp: boolean
) {
	const set: Record<string, unknown> = {};
	const changes: string[] = [];
	if (input.name !== undefined && input.name !== server.name) {
		set.name = input.name;
		changes.push("name");
	}
	const group = planServerGroup(server.group, input.group);
	if (group !== undefined) {
		set.group = group;
		changes.push("group");
	}
	// v4 F10: trial servers keep the forced auto-hibernate.
	if (input.autoHibernate && !server.trial?.active) {
		set.autoHibernate = input.autoHibernate;
		changes.push("auto-hibernate");
	}
	// v8: the backup before sleep (absent = on).
	if (
		input.autoBackupOnSleep !== undefined &&
		input.autoBackupOnSleep !== (server.autoBackupOnSleep !== false)
	) {
		set.autoBackupOnSleep = input.autoBackupOnSleep;
		changes.push("backup before sleep");
	}
	if (planAutoWake(server, game, input, staticIp)) {
		set["autoWake.enabled"] = input.autoWake?.enabled;
		changes.push("auto-wake");
	}
	let variablesChanged = false;
	let runtimeOnly = false;
	if (input.variables) {
		const issues = validateVariables(game, input.variables);
		if (issues.length > 0) {
			throw badRequest("Invalid variables", issues);
		}
		// A generated password reset to its (empty) default gets a fresh one (v3 H1).
		const { variables: merged } = fillGeneratedSecrets(
			game,
			mergeVariables(server.gameId, server.variables, input.variables)
		);
		const previous = Object.fromEntries(server.variables.entries());
		variablesChanged =
			JSON.stringify(sorted(previous)) !== JSON.stringify(sorted(merged));
		assertJavaRuntimeUsable(game, input.variables, merged);
		if (variablesChanged) {
			set.variables = merged;
			changes.push("startup variables");
			runtimeOnly = onlyRuntimeVariablesChanged(game, previous, merged);
		}
	}
	return { changes, runtimeOnly, set, variablesChanged };
}

/**
 * Java runtime (pt-java): a PATCH that sets `TYPE` or `JAVA_RUNTIME` may
 * not leave an image that cannot run the server type (CurseForge modpacks
 * need Java 17 or newer). Other edits are never blocked by it.
 */
export function assertJavaRuntimeUsable(
	game: GameDefinition,
	incoming: Record<string, string>,
	merged: Record<string, string>
): void {
	if (!(JAVA_RUNTIME_VARIABLE in incoming || "TYPE" in incoming)) {
		return;
	}
	const issue = javaRuntimeIssue(game, merged);
	if (issue) {
		throw badRequest(issue, [{ key: JAVA_RUNTIME_VARIABLE, message: issue }]);
	}
}

/**
 * Whether only `runtime` group variables (the Java runtime) changed: they
 * apply on the next start, so a running game is not restarted for them.
 */
export function onlyRuntimeVariablesChanged(
	game: GameDefinition,
	previous: Record<string, string>,
	merged: Record<string, string>
): boolean {
	const runtimeKeys = new Set(
		game.variables
			.filter((variable) => variable.group === "runtime")
			.map((variable) => variable.key)
	);
	const keys = new Set([...Object.keys(previous), ...Object.keys(merged)]);
	return [...keys].every(
		(key) => previous[key] === merged[key] || runtimeKeys.has(key)
	);
}

interface NetworkUpdate {
	changes: string[];
	/** The runtime config changed (extra ports, SFTP). */
	configChanged: boolean;
	/** DNS / firewall changed: queue a network redeploy. */
	redeploy: boolean;
	set: Record<string, unknown>;
	unset: Record<string, "">;
}

/**
 * v4 PATCH fields: vanity subdomain (F5), public status (F12), extra ports
 * (F13) and SFTP (F9). Validates and returns what to write and apply.
 */
async function planNetworkUpdate(
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	config: AppDeps["config"]
): Promise<NetworkUpdate> {
	const out: NetworkUpdate = {
		changes: [],
		configChanged: false,
		redeploy: false,
		set: {},
		unset: {},
	};
	const plan = getPlan(server.planId);
	const limits = plan
		? serverLimits(plan, Boolean(server.trial?.active))
		: null;
	const subdomain = await planSubdomain(out, server, input, config);
	planPublicStatus(out, server, input, subdomain);
	planExtraPorts(out, server, game, input, limits?.maxExtraPorts ?? 0);
	planSftp(out, server, input, limits?.sftp ?? false);
	return out;
}

/** F5: claim or release the vanity label; returns the label after the PATCH. */
async function planSubdomain(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	config: AppDeps["config"]
): Promise<string | null> {
	const current = server.subdomain ?? null;
	if (input.subdomain === undefined || input.subdomain === current) {
		return current;
	}
	out.changes.push("subdomain");
	out.redeploy = true;
	if (input.subdomain === null) {
		out.unset.subdomain = "";
		return null;
	}
	if (!config.dnsZone) {
		throw conflict("Subdomains need a platform DNS zone", "domains_disabled");
	}
	const availability = await subdomainAvailability(
		input.subdomain,
		config.dnsZone,
		server._id.toString()
	);
	if (!availability.available) {
		const taken = availability.reason === "taken";
		throw conflict(
			taken ? "That name is already taken" : "That name cannot be used",
			taken ? "subdomain_taken" : "subdomain_invalid"
		);
	}
	out.set.subdomain = availability.label;
	return availability.label;
}

/** F12: the public page needs a label; releasing the label turns it off. */
function planPublicStatus(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	subdomain: string | null
): void {
	if (!input.publicStatus) {
		if (subdomain === null && server.publicStatus?.enabled) {
			out.set["publicStatus.enabled"] = false;
		}
		return;
	}
	if (input.publicStatus.enabled && !subdomain) {
		throw badRequest(
			"Claim a subdomain first: it is the public page's address"
		);
	}
	const next = {
		enabled: input.publicStatus.enabled,
		publicWake: input.publicStatus.publicWake,
		showPlayerNames: input.publicStatus.showPlayerNames,
	};
	const current = {
		enabled: Boolean(server.publicStatus?.enabled),
		publicWake: Boolean(server.publicStatus?.publicWake),
		showPlayerNames: Boolean(server.publicStatus?.showPlayerNames),
	};
	if (JSON.stringify(next) !== JSON.stringify(current)) {
		out.set.publicStatus = next;
		out.changes.push("public status");
	}
}

/**
 * v5 B4/B5: the first extra ports of a server create its "Extras"
 * Firewall (games share one Firewall each, SFTP included), so turning them
 * on is refused (409 `capacity_unavailable`) when one more Firewall would
 * reach the refuse ratio. Changing an existing list adds none.
 */
async function assertExtraPortsCapacity(
	deps: AppDeps,
	server: GameServerDoc,
	network: NetworkUpdate
): Promise<void> {
	const next = network.set.extraPorts as unknown[] | undefined;
	const adds =
		(server.extraPorts?.length ?? 0) === 0 && (next?.length ?? 0) > 0;
	if (adds && (await deps.capacity.blockingNeeded({ firewalls: 1 }))) {
		throw capacityUnavailable({
			location: server.location,
			planId: server.planId,
			reason: "account_limit",
		});
	}
}

/** F13: validate the full list against the game and the plan. */
function planExtraPorts(
	out: NetworkUpdate,
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	allowed: number
): void {
	if (input.extraPorts === undefined) {
		return;
	}
	const validated = validateExtraPorts(game, input.extraPorts);
	if (!validated.ok) {
		const { ok: _ok, ...details } = validated;
		throw new ApiHttpError(400, "ports_invalid", validated.message, details);
	}
	if (validated.ports.length > allowed) {
		throw new ApiHttpError(
			400,
			"ports_invalid",
			allowed === 0
				? "Extra ports are not available on this plan"
				: `At most ${allowed} extra ports on this plan`,
			{ code: "too_many", message: "Too many extra ports" }
		);
	}
	const before = formatExtraPortsEnv(server.extraPorts ?? []);
	const after = formatExtraPortsEnv(validated.ports);
	const labels = (ports: readonly { label: string }[]) =>
		JSON.stringify(ports.map((port) => port.label));
	if (
		before === after &&
		labels(server.extraPorts ?? []) === labels(validated.ports)
	) {
		return;
	}
	out.set.extraPorts = validated.ports;
	out.changes.push("extra ports");
	out.configChanged = true;
	out.redeploy ||= before !== after;
}

/** F9: the firewall port only follows agents that run the SFTP server. */
function planSftp(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	allowed: boolean
): void {
	if (
		input.sftpEnabled === undefined ||
		input.sftpEnabled === Boolean(server.sftpEnabled)
	) {
		return;
	}
	if (input.sftpEnabled && !allowed) {
		throw conflict("SFTP is not available on this plan", "sftp_unavailable");
	}
	out.set.sftpEnabled = input.sftpEnabled;
	out.changes.push(input.sftpEnabled ? "SFTP enabled" : "SFTP disabled");
	out.configChanged = true;
	out.redeploy ||= (server.agent?.features ?? []).includes("sftp");
}

/** Write a PATCH (`$set` + `$unset`); a lost subdomain race is 409. */
async function saveServerUpdate(
	store: AppDeps["store"],
	serverId: string,
	set: Record<string, unknown>,
	unset: Record<string, "">,
	fallback: GameServerDoc
): Promise<GameServerDoc> {
	try {
		const update: Record<string, unknown> = {};
		if (Object.keys(set).length > 0) {
			update.$set = set;
		}
		if (Object.keys(unset).length > 0) {
			update.$unset = unset;
		}
		return (await store.update(serverId, update)) ?? fallback;
	} catch (error) {
		if ((error as { code?: number }).code === 11_000) {
			throw conflict("That name is already taken", "subdomain_taken");
		}
		throw error;
	}
}

function sorted(record: Record<string, string>): [string, string][] {
	return Object.entries(record).sort(([a], [b]) => a.localeCompare(b));
}
