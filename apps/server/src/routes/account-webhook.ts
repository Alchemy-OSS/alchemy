import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import {
	ACCOUNT_WEBHOOK_DELIVERIES_LIMIT,
	type AccountWebhookDeliveriesResponse,
	type AccountWebhookDelivery,
	type AccountWebhookDto,
	AccountWebhookInputSchema,
	type AccountWebhookResponse,
	type RotateAccountWebhookSecretResponse,
	type SetAccountWebhookResponse,
} from "@alchemy/shared/account-webhook";
import { Hono } from "hono";
import { z } from "zod";

import { badRequest, conflict, notFound, tooManyRequests } from "../lib/errors";
import { isDuplicateKeyError } from "../lib/mongo-errors";
import { readJson } from "../lib/validate";
import {
	type AccountWebhookChannel,
	accountWebhookTestPayload,
	findAccountWebhook,
} from "../notifications/account-events";
import type { Notifier } from "../notifications/notifier";
import { logAccountEvent } from "../services/account-security";
import type { AppDeps, AppEnv } from "../types";
import { newSigningSecret, validChannelTarget } from "./notifications";

const PATH = "/api/account/webhook";
const PUBLIC_URL_MESSAGE = "Must be a public https URL";

function toDelivery(entry: {
	_id: { toString: () => string };
	attempts: number;
	createdAt: Date;
	lastError: string | null;
	nextAttemptAt: Date;
	payload: unknown;
	sentAt: Date | null;
	status: AccountWebhookDelivery["status"];
}): AccountWebhookDelivery {
	const payload = entry.payload as Pick<
		AccountWebhookDelivery,
		"event" | "occurredAt"
	> & { server: { id: string } };
	return {
		attempts: entry.attempts,
		createdAt: entry.createdAt.toISOString(),
		event: payload.event,
		id: entry._id.toString(),
		lastError: entry.lastError,
		nextAttemptAt:
			entry.status === "pending" ? entry.nextAttemptAt.toISOString() : null,
		occurredAt: payload.occurredAt,
		sentAt: entry.sentAt?.toISOString() ?? null,
		serverId: payload.server.id,
		status: entry.status,
	};
}

/**
 * The account webhook (issue #107), mounted by `createAccountRoutes`, which
 * requires the user; the route registry refuses API keys. It is a
 * notification channel without a server: same sealing, address checks,
 * signature and outbox as a server's webhooks.
 */
export function createAccountWebhookRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const allowPrivateHosts =
		deps.config.e2e.allowPrivateHosts && deps.config.nodeEnv !== "production";
	// The shared schema's address check (https only), re-run with the e2e seam.
	const inputSchema = z
		.object(AccountWebhookInputSchema.shape)
		.superRefine((input, ctx) => {
			if (!validChannelTarget("webhook", input.url, allowPrivateHosts)) {
				ctx.addIssue({
					code: "custom",
					message: PUBLIC_URL_MESSAGE,
					path: ["url"],
				});
			}
		});

	const notifier = (): Notifier => {
		if (!deps.notifier) {
			throw conflict(
				"Notifications are not available on this server",
				"notifications_disabled"
			);
		}
		return deps.notifier;
	};
	const dto = (channel: AccountWebhookChannel): AccountWebhookDto => ({
		createdAt: channel.createdAt.toISOString(),
		id: channel._id.toString(),
		lastDeliveredAt: channel.lastDeliveredAt?.toISOString() ?? null,
		lastError: channel.lastError,
		targetPreview: notifier().targetPreview(channel),
		updatedAt: channel.updatedAt.toISOString(),
	});
	const loadWebhook = async (
		userId: string
	): Promise<AccountWebhookChannel> => {
		const channel = await findAccountWebhook(userId);
		if (!channel) {
			throw notFound("No account webhook is set");
		}
		return channel;
	};

	const createWebhook = async (
		userId: string,
		url: string
	): Promise<SetAccountWebhookResponse> => {
		const box = notifier();
		const signingSecret = newSigningSecret();
		try {
			const created = await NotificationChannel.create({
				accountId: userId,
				createdBy: userId,
				enabled: true,
				events: [],
				kind: "webhook",
				ownerId: userId,
				secret: box.seal(signingSecret),
				serverId: null,
				target: box.seal(url),
			});
			return {
				signingSecret,
				webhook: dto(created.toObject() as AccountWebhookChannel),
			};
		} catch (error) {
			if (isDuplicateKeyError(error)) {
				throw conflict("The webhook was just set by another request");
			}
			throw error;
		}
	};

	app.get(PATH, async (c) => {
		const channel = await findAccountWebhook(c.var.user.id);
		const response: AccountWebhookResponse = {
			webhook: channel ? dto(channel) : null,
		};
		return c.json(response);
	});

	app.put(PATH, async (c) => {
		const { user } = c.var;
		const box = notifier();
		const { url } = await readJson(c, inputSchema);
		try {
			await box.assertPublicDestination(url);
		} catch (error) {
			throw badRequest(
				error instanceof Error ? error.message : "Invalid destination",
				[{ message: PUBLIC_URL_MESSAGE, path: "url" }]
			);
		}
		const updated = await NotificationChannel.findOneAndUpdate(
			{ accountId: user.id },
			{ $set: { lastError: null, target: box.seal(url) } },
			{ returnDocument: "after" }
		)
			.lean<AccountWebhookChannel>()
			.exec();
		const response: SetAccountWebhookResponse = updated
			? { signingSecret: null, webhook: dto(updated) }
			: await createWebhook(user.id, url);
		await logAccountEvent(user.id, "account.webhook_set", {
			target: response.webhook.targetPreview,
		});
		return c.json(response);
	});

	app.delete(PATH, async (c) => {
		const { user } = c.var;
		const channel = await loadWebhook(user.id);
		await NotificationChannel.deleteOne({ _id: channel._id }).exec();
		await NotificationOutbox.updateMany(
			{ channelId: channel._id, status: "pending" },
			{ $set: { lastError: "The webhook was removed", status: "failed" } }
		).exec();
		await logAccountEvent(user.id, "account.webhook_removed");
		return c.json({ ok: true });
	});

	app.post(`${PATH}/rotate-secret`, async (c) => {
		const { user } = c.var;
		const box = notifier();
		const channel = await loadWebhook(user.id);
		const signingSecret = newSigningSecret();
		await NotificationChannel.updateOne(
			{ _id: channel._id },
			{ $set: { secret: box.seal(signingSecret) } }
		).exec();
		await logAccountEvent(user.id, "account.webhook_secret_rotated");
		const response: RotateAccountWebhookSecretResponse = { signingSecret };
		return c.json(response);
	});

	app.post(`${PATH}/test`, async (c) => {
		const { user } = c.var;
		const wait = deps.limits.notificationTests.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const channel = await loadWebhook(user.id);
		return c.json(
			await notifier().deliverNow(channel, accountWebhookTestPayload())
		);
	});

	app.get(`${PATH}/deliveries`, async (c) => {
		const channel = await findAccountWebhook(c.var.user.id);
		const entries = channel
			? await NotificationOutbox.find({ channelId: channel._id })
					.sort({ createdAt: -1 })
					.limit(ACCOUNT_WEBHOOK_DELIVERIES_LIMIT)
					.lean()
					.exec()
			: [];
		const response: AccountWebhookDeliveriesResponse = {
			deliveries: entries.map((entry) => toDelivery(entry)),
		};
		return c.json(response);
	});

	return app;
}
