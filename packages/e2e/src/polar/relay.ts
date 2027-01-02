import { createHmac, timingSafeEqual } from "node:crypto";
import { appendFileSync } from "node:fs";

import { serve } from "bun";
import { z } from "zod";

import { API_URL } from "../stack/config";
import { BUYER_PREFIX, DELIVERIES_FILE, type Delivery } from "./run";

/**
 * Stands between the public tunnel and the API of the stack, so that the
 * tunnel opens one path and not the whole development API. It lets in only
 * webhooks that Polar signed and that are about this run's buyers: the
 * sandbox organisation is shared, and its other events are not ours.
 *
 * Polar signs for endpoints made since 8 September 2026 as Standard Webhooks
 * does (the key is the decoded part after `whsec_`), and before with the bytes
 * of the whole secret. When the API refuses the first kind, the relay signs
 * the same body the old way, so a run still tests the rest. The spec
 * `webhook-signature` fails then. An event whose handler failed is no refused
 * signature: Polar gets the 400 and sends the event again, as it does live.
 * https://polar.sh/docs/integrate/webhooks/delivery
 */

export const WEBHOOK_PATH = "/api/auth/polar/webhooks";

const SECRET_PREFIX = "whsec_";
const MAX_BODY_BYTES = 1_000_000;
const IDLE_SECONDS = 120;
const REFUSED = 400;
/** In the answer when the signature was good but handling the event failed. */
const HANDLER_FAILED = "See server logs";

const EventSchema = z.object({
	data: z.object({
		cancel_at_period_end: z.boolean().optional(),
		id: z.string(),
		subscription_id: z.string().nullish(),
	}),
	type: z.string(),
});

function sign(key: Buffer, signedText: string): string {
	return `v1,${createHmac("sha256", key).update(signedText).digest("base64")}`;
}

function sameText(left: string, right: string): boolean {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
}

function record(
	eventId: string,
	body: string,
	result: Pick<Delivery, "answer" | "resigned">
): void {
	const { data, type } = EventSchema.parse(JSON.parse(body));
	const line: Delivery = {
		...result,
		cancelAtPeriodEnd: data.cancel_at_period_end ?? null,
		eventId,
		subscriptionId: type.startsWith("subscription.")
			? data.id
			: (data.subscription_id ?? null),
		type,
	};
	appendFileSync(DELIVERIES_FILE, `${JSON.stringify(line)}\n`);
}

async function relay(request: Request, secret: string): Promise<Response> {
	const body = await request.text();
	const eventId = request.headers.get("webhook-id") ?? "";
	const timestamp = request.headers.get("webhook-timestamp") ?? "";
	const sent = (request.headers.get("webhook-signature") ?? "").split(" ");
	const signedText = `${eventId}.${timestamp}.${body}`;
	const oldSignature = sign(Buffer.from(secret, "utf8"), signedText);
	const newSignature = sign(
		Buffer.from(secret.replace(SECRET_PREFIX, ""), "base64"),
		signedText
	);
	const signedByPolar = sent.some(
		(one) => sameText(one, oldSignature) || sameText(one, newSignature)
	);
	if (!signedByPolar) {
		return new Response("not signed by Polar", { status: 401 });
	}
	if (!body.includes(BUYER_PREFIX)) {
		return new Response("not of this run", { status: 200 });
	}
	const forward = (signature: string) =>
		fetch(`${API_URL}${WEBHOOK_PATH}`, {
			body,
			headers: {
				"content-type": "application/json",
				"webhook-id": eventId,
				"webhook-signature": signature,
				"webhook-timestamp": timestamp,
			},
			method: "POST",
		});
	let response = await forward(sent.join(" "));
	let resigned = false;
	if (
		response.status === REFUSED &&
		!(await response.text()).includes(HANDLER_FAILED)
	) {
		const again = await forward(oldSignature);
		resigned = again.status !== REFUSED;
		response = again;
	}
	record(eventId, body, { answer: response.status, resigned });
	return new Response(null, { status: response.status });
}

/** Starts the relay; it answers 503 until it knows the webhook's secret. */
export function startRelay(): {
	port: number;
	acceptSecret: (secret: string) => void;
} {
	let secret: string | null = null;
	const server = serve({
		fetch: (request) => {
			if (
				request.method !== "POST" ||
				new URL(request.url).pathname !== WEBHOOK_PATH
			) {
				return new Response(null, { status: 404 });
			}
			return secret
				? relay(request, secret)
				: new Response(null, { status: 503 });
		},
		hostname: "127.0.0.1",
		idleTimeout: IDLE_SECONDS,
		maxRequestBodySize: MAX_BODY_BYTES,
		port: 0,
	});
	return {
		acceptSecret: (value) => {
			secret = value;
		},
		port: Number(server.port),
	};
}
