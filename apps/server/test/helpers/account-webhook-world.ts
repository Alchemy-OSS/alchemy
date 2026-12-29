import { expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import {
	type AccountWebhookDeliveriesResponse,
	type AccountWebhookPayload,
	AccountWebhookPayloadSchema,
	type AccountWebhookResponse,
	type SetAccountWebhookResponse,
} from "@alchemy/shared/account-webhook";
import {
	DELIVERY_HEADER,
	EVENT_HEADER,
	SIGNATURE_HEADER,
	verifyWebhookSignature,
} from "@alchemy/shared/notifications";

import { Notifier } from "../../src/notifications/notifier";
import {
	createGameServer,
	createTestApp,
	type TestAppOptions,
	type TestUser,
} from "./app";

/** The account webhook (issue #107) with a receiver that keeps what it got. */

export const WEBHOOK_PATH = "/api/account/webhook";
const DELIVERIES_PATH = `${WEBHOOK_PATH}/deliveries`;
export const HOOK_URL = "https://hooks.example.com/alchemy";
const PUBLIC_ADDRESS = "93.184.216.34";
const DAY_MS = 24 * 60 * 60_000;
const MAX_PASSES = 10;

/** One request the receiver got. */
export interface Hit {
	body: AccountWebhookPayload;
	deliveryId: string | undefined;
	event: string | undefined;
	/** The body as it was sent: what the signature covers. */
	raw: string;
	signature: string;
	url: string;
}

/** A pass this late finds every event settled and every retry due. */
export const tomorrow = () => new Date(Date.now() + DAY_MS);

export const signedWith = (hit: Hit | undefined, secret: string) =>
	hit
		? verifyWebhookSignature({
				body: hit.raw,
				header: hit.signature,
				secret,
			})
		: Promise.resolve(false);

export function webhookWorld(options: Omit<TestAppOptions, "notifier"> = {}) {
	const hits: Hit[] = [];
	const receiver = {
		/** What the webhook's host resolves to. */
		address: PUBLIC_ADDRESS,
		retryAfter: null as string | null,
		status: 200,
	};
	const receive = (
		url: string,
		init: { body: string; headers: Record<string, string> }
	): Promise<Response> => {
		hits.push({
			body: AccountWebhookPayloadSchema.parse(JSON.parse(init.body)),
			deliveryId: init.headers[DELIVERY_HEADER],
			event: init.headers[EVENT_HEADER],
			raw: init.body,
			signature: init.headers[SIGNATURE_HEADER] ?? "",
			url,
		});
		const headers = new Headers();
		if (receiver.retryAfter) {
			headers.set("retry-after", receiver.retryAfter);
		}
		return Promise.resolve(
			new Response(null, { headers, status: receiver.status })
		);
	};
	/** The notifier of one API process. */
	const notifierOf = (workerId: string) =>
		new Notifier({
			email: null,
			fetch: receive as unknown as typeof fetch,
			resolveHost: () => Promise.resolve([receiver.address]),
			secret: "s".repeat(32),
			webUrl: "https://app.test",
			workerId,
		});
	const notifier = notifierOf("test");
	const t = createTestApp({ ...options, notifier });

	const put = (user: TestUser, url = HOOK_URL) =>
		t.request(user, "PUT", WEBHOOK_PATH, { url });
	const set = async (user: TestUser, url = HOOK_URL) => {
		const response = await put(user, url);
		expect(response.status).toBe(200);
		return (await response.json()) as SetAccountWebhookResponse;
	};
	/** Set the first webhook of `user`; its signing secret. */
	const secretOf = async (user: TestUser, url = HOOK_URL): Promise<string> => {
		const { signingSecret } = await set(user, url);
		if (!signingSecret) {
			throw new Error("the account had a webhook already");
		}
		return signingSecret;
	};
	const webhook = async (user: TestUser) => {
		const response = await t.request(user, "GET", WEBHOOK_PATH);
		expect(response.status).toBe(200);
		return ((await response.json()) as AccountWebhookResponse).webhook;
	};
	const deliveries = async (user: TestUser) => {
		const response = await t.request(user, "GET", DELIVERIES_PATH);
		expect(response.status).toBe(200);
		return ((await response.json()) as AccountWebhookDeliveriesResponse)
			.deliveries;
	};
	/** Deliver until nothing waits (a pass may leave an entry for the next). */
	const drain = async (): Promise<void> => {
		for (let pass = 0; pass < MAX_PASSES; pass += 1) {
			await notifier.deliverDue(tomorrow());
			if (!(await NotificationOutbox.exists({ status: "pending" }))) {
				return;
			}
		}
		throw new Error("deliveries are still pending");
	};
	/** One event of `owner`: a server deleted before it was paid. Its id. */
	const deleteServer = async (owner: TestUser): Promise<string> => {
		const server = await createGameServer(owner.id, {
			status: "pending_payment",
		});
		const id = server._id.toString();
		const response = await t.request(owner, "DELETE", `/api/servers/${id}`);
		expect(response.ok).toBe(true);
		return id;
	};

	return {
		deleteServer,
		deliveries,
		drain,
		hits,
		notifier,
		notifierOf,
		put,
		receiver,
		secretOf,
		set,
		t,
		webhook,
	};
}

/** The events that still wait on a server record. */
export const waitingEvents = async (serverId: string) => {
	const server = await GameServer.findById(serverId).lean().exec();
	return server?.accountEvents ?? [];
};
