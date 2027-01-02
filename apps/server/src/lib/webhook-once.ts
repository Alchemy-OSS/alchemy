import {
	isForgedPolarWebhook,
	withReadablePolarSignature,
} from "@alchemy/auth/lib/payments";
import {
	WEBHOOK_EVENT_RETENTION_MS,
	WebhookEvent,
} from "@alchemy/db/models/webhook-event.model";
import type { MiddlewareHandler } from "hono";
import { isDuplicateKeyError } from "./mongo-errors";

/** A delivery that crashed mid-run frees its event after this long. */
export const WEBHOOK_PROCESSING_LEASE_MS = 5 * 60_000;

/** Standard Webhooks ids (`msg_…`); anything else is passed through. */
const EVENT_ID = /^[\w.:-]{1,200}$/;

type Claim = "busy" | "claimed" | "done";

/**
 * #64: run a webhook's handlers once per event id. Polar (Standard
 * Webhooks) sends the same signed `webhook-id` header on every retry of
 * one event; the first delivery claims it, a 2xx marks it done, and any
 * other answer frees it so the provider's retry runs it again. A repeat of
 * a done event gets `200` without running anything; one arriving while the
 * first still runs gets `409`, so the provider retries it later.
 *
 * #89 L2: with `isForged`, a delivery whose signature fails claims nothing
 * (the handler behind this still answers it 400), so a forged request
 * cannot hold a real event's id, even briefly.
 */
export function webhookOnce(
	source: string,
	path: string,
	clock: () => Date = () => new Date(),
	isForged?: (request: Request) => Promise<boolean>
): MiddlewareHandler {
	return async (c, next) => {
		const eventId = c.req.header("webhook-id");
		if (
			c.req.method !== "POST" ||
			c.req.path !== path ||
			!(eventId && EVENT_ID.test(eventId))
		) {
			return next();
		}
		if (isForged && (await isForged(c.req.raw))) {
			return next();
		}
		const key = `${source}:${eventId}`;
		const now = clock();
		const lockedUntil = new Date(now.getTime() + WEBHOOK_PROCESSING_LEASE_MS);
		const claim = await claimEvent(key, now, lockedUntil);
		if (claim === "done") {
			return c.json({ duplicate: true, received: true }, 200);
		}
		if (claim === "busy") {
			return c.json(
				{ code: "webhook_in_progress", error: "This event is being processed" },
				409
			);
		}
		let ok = false;
		try {
			await next();
			ok = c.res.status >= 200 && c.res.status < 300;
		} finally {
			await settle(key, lockedUntil, ok, clock());
		}
	};
}

async function claimEvent(
	key: string,
	now: Date,
	lockedUntil: Date
): Promise<Claim> {
	try {
		await WebhookEvent.create({
			_id: key,
			expiresAt: new Date(now.getTime() + WEBHOOK_EVENT_RETENTION_MS),
			lockedUntil,
			status: "processing",
		});
		return "claimed";
	} catch (error) {
		if (!isDuplicateKeyError(error)) {
			throw error;
		}
	}
	// A delivery that died mid-run left an expired lease: take it over.
	const taken = await WebhookEvent.findOneAndUpdate(
		{ _id: key, lockedUntil: { $lte: now }, status: "processing" },
		{ $set: { lockedUntil } }
	)
		.lean()
		.exec();
	if (taken) {
		return "claimed";
	}
	const row = await WebhookEvent.findById(key, { status: 1 }).lean().exec();
	return row?.status === "done" ? "done" : "busy";
}

/** Mark the event done, or free this delivery's claim for a retry. */
async function settle(
	key: string,
	lockedUntil: Date,
	ok: boolean,
	now: Date
): Promise<void> {
	if (ok) {
		await WebhookEvent.updateOne(
			{ _id: key },
			{ $set: { doneAt: now, lockedUntil: null, status: "done" } }
		).exec();
		return;
	}
	await WebhookEvent.deleteOne({
		_id: key,
		lockedUntil,
		status: "processing",
	}).exec();
}

const POLAR_WEBHOOK_PATH = "/api/auth/polar/webhooks";

/**
 * The Polar webhook endpoint of the Better Auth plugin, run once per event.
 * A delivery signed the newer way reaches the plugin with a signature it can
 * check (#314).
 */
export function polarWebhookOnce(secret: string | null): MiddlewareHandler {
	const once = webhookOnce(
		"polar",
		POLAR_WEBHOOK_PATH,
		undefined,
		secret
			? async (request) =>
					isForgedPolarWebhook(
						await request.clone().text(),
						request.headers,
						secret
					)
			: undefined
	);
	return async (c, next) => {
		const { raw } = c.req;
		if (secret && raw.method === "POST" && c.req.path === POLAR_WEBHOOK_PATH) {
			const body = await raw.clone().text();
			const headers = withReadablePolarSignature(body, raw.headers, secret);
			if (headers !== raw.headers) {
				c.req.raw = new Request(raw, { headers });
			}
		}
		return once(c, next);
	};
}
