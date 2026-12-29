import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	type PartnerCheckoutInput,
	PartnerCheckoutInputSchema,
	type PartnerSubscriptionResponse,
} from "@alchemy/shared/partner";
import {
	type PartnerScope,
	partnerReturnAllowed,
} from "@alchemy/shared/partner-scope";
import { type Context, Hono } from "hono";

import { assertAccountPaid } from "../billing/account-unpaid";
import { setPartnerRenewal } from "../billing/partner-checkout";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { waitWithLease } from "../lib/server-action-lock";
import { assertStartsAllowed } from "../lib/starts-paused";
import { readJson } from "../lib/validate";
import { assertConsent } from "../services/account-state";
import {
	assertRoomForServer,
	countOwnedServers,
	serverLimitFor,
} from "../services/server-limit";
import { assertCanSell } from "../services/server-rules";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv, SessionUser } from "../types";
import { isOperator } from "./account";
import { newServerFields } from "./new-server-fields";
import {
	type CreateIntent,
	createdWithKey,
	insertWithUniqueSlug,
	oneCreateAtATime,
	readCreateIntent,
} from "./server-create-guard";
import { logCreated } from "./server-created-activity";
import { resolveCreateInput } from "./servers";

/**
 * Issue #105: a platform sells servers to its own customers
 * (`@alchemy/shared/partner`). The server belongs to the platform's account
 * and deploys once Polar reports the payment, like any paid server; the
 * customer only sees the Polar checkout.
 */

/** The partner key of a request: its id and what it may do. */
interface PartnerKey {
	keyId: string;
	scope: PartnerScope;
}

/**
 * Only an API key with `partner` in its scope passes, and only while its
 * owner is an operator: a session and every other key are refused.
 */
function partnerKey(c: Context<AppEnv>, config: AppDeps["config"]): PartnerKey {
	const { principal, user } = c.var;
	const scope = principal?.scope?.partner;
	if (!(principal?.keyId && scope && isOperator(config, user))) {
		throw forbidden("This needs a partner API key");
	}
	return { keyId: principal.keyId, scope };
}

function assertReturnUrls(
	input: Pick<PartnerCheckoutInput, "cancelUrl" | "successUrl">,
	{ returnOrigins }: PartnerScope
): void {
	for (const field of ["successUrl", "cancelUrl"] as const) {
		if (!partnerReturnAllowed(input[field], returnOrigins)) {
			throw badRequest(
				`${field} must be an https address on one of the return origins of this API key`
			);
		}
	}
}

/** The server an earlier request with this Idempotency-Key made, and its open checkout. */
async function replayed(
	deps: AppDeps,
	server: GameServerDoc,
	user: SessionUser,
	keyId: string
) {
	const { billing, config, store } = deps;
	if (server.partner?.keyId !== keyId) {
		throw conflict(
			"This Idempotency-Key was used for another request",
			"idempotency_key_used"
		);
	}
	if (server.status !== "pending_payment") {
		return { checkoutUrl: null, server: store.toDto(server) };
	}
	// Starts paused: no payment is taken for a server that cannot start.
	assertStartsAllowed(config);
	const serverId = server._id.toString();
	const checkout = await waitWithLease(
		`checkout:${serverId}`,
		60_000,
		async () =>
			billing.reopenCheckout((await store.findById(serverId)) ?? server, user)
	);
	const fresh = (await store.findById(serverId)) ?? server;
	return { checkoutUrl: checkout.url, server: store.toDto(fresh) };
}

async function createForCustomer(
	deps: AppDeps,
	request: {
		input: PartnerCheckoutInput;
		intent: CreateIntent | null;
		keyId: string;
		user: SessionUser;
	}
) {
	const { billing, config, store } = deps;
	const { input, intent, keyId, user } = request;
	const { cancelUrl, customerEmail, externalRef, successUrl, ...server } =
		input;
	const createInput = { ...server, staticIp: false, trial: false };
	const [, count, limit] = await Promise.all([
		assertConsent(user.id),
		countOwnedServers(user.id),
		serverLimitFor(user.id, config),
	]);
	const { game, plan } = resolveCreateInput(createInput, billing, config);
	assertRoomForServer(count, limit);
	await assertCanSell(deps, {
		location: createInput.location,
		plan,
		staticIp: false,
	});
	const { fields, paid } = await newServerFields(
		deps,
		createInput,
		game,
		plan,
		user.id
	);
	if (!paid) {
		throw badRequest("This plan is not sold through a checkout");
	}
	await assertAccountPaid(billing.unpaid.invoices, user.id);
	const created = await insertWithUniqueSlug({
		...fields,
		...intent,
		externalRef,
		partner: {
			cancelUrl,
			createdAt: new Date(),
			customerEmail,
			keyId,
			successUrl,
		},
	});
	try {
		const checkout = await billing.createCheckout(created, user);
		// Recorded before the address leaves the API: the payment binds to it.
		created.billing.checkoutId = checkout.id;
		await created.save();
		deps.capacity.invalidate();
		await logCreated(created, game, plan, createInput, user.id);
		return { checkoutUrl: checkout.url, server: store.toDto(created) };
	} catch (error) {
		await GameServer.deleteOne({ _id: created._id }).exec();
		throw error;
	}
}

export function createPartnerRoutes(deps: AppDeps) {
	const { billing, config } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.post("/servers", async (c) => {
		const { user } = c.var;
		const { keyId, scope } = partnerKey(c, config);
		const intent = await readCreateIntent(c);
		return await oneCreateAtATime(user.id, async () => {
			const replay = await createdWithKey(user.id, intent);
			if (replay) {
				return c.json(await replayed(deps, replay, user, keyId), 200);
			}
			// One customer pays for one server, so there has to be a subscription
			// per server; usage billing puts all servers on the owner's invoice.
			if (billing.mode !== "subscription") {
				throw conflict(
					"Partner checkouts need monthly billing on this API",
					"billing_disabled"
				);
			}
			assertStartsAllowed(config);
			const input = await readJson(c, PartnerCheckoutInputSchema);
			assertReturnUrls(input, scope);
			return c.json(
				await createForCustomer(deps, { input, intent, keyId, user }),
				201
			);
		});
	});

	/** A server this very key created; 404 for every other id. */
	const soldServer = async (c: Context<AppEnv>, serverId: string) => {
		const { keyId } = partnerKey(c, config);
		const server = isObjectIdString(serverId)
			? await GameServer.findOne({
					_id: toObjectId(serverId),
					"partner.keyId": keyId,
					status: { $ne: "deleted" },
					userId: c.var.user.id,
				}).exec()
			: null;
		if (!server) {
			throw notFound("Server not found");
		}
		return server;
	};

	const setRenewal = async (
		c: Context<AppEnv>,
		serverId: string,
		cancelAtPeriodEnd: boolean
	) => {
		const server = await soldServer(c, serverId);
		const renewal = await setPartnerRenewal(
			billing.polar,
			server,
			cancelAtPeriodEnd
		);
		const body: PartnerSubscriptionResponse = { ...renewal, serverId };
		return c.json(body);
	};
	app.post("/servers/:id/cancel", (c) =>
		setRenewal(c, c.req.param("id"), true)
	);
	app.post("/servers/:id/resume", (c) =>
		setRenewal(c, c.req.param("id"), false)
	);

	return app;
}
