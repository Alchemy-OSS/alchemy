import { GameServer } from "@alchemy/db/models/game-server.model";
import type { NotificationChannelFields } from "@alchemy/db/models/notification-channel.model";

import type { EmailTransport } from "../lib/email";
import { createLogger } from "../lib/logger";
import { findUser } from "../services/users";
import { channelDisabledEmail } from "./render";

const log = createLogger("notifications");

/** Tell the owner that a channel of their server was turned off. */
export async function emailChannelDisabled(
	channel: Pick<
		NotificationChannelFields,
		"kind" | "lastError" | "name" | "ownerId" | "serverId"
	>,
	options: {
		email: EmailTransport | null;
		logEmailsWithoutTransport?: boolean;
		targetPreview: string;
		webUrl: string;
	}
): Promise<void> {
	const [owner, server] = await Promise.all([
		findUser(channel.ownerId),
		channel.serverId
			? GameServer.findById(channel.serverId).select({ name: 1 }).lean().exec()
			: Promise.resolve(null),
	]);
	if (!(owner?.email && server)) {
		return;
	}
	const message = await channelDisabledEmail({
		channelLabel: `${channel.name ? `"${channel.name}" ` : ""}(${channel.kind}, ${options.targetPreview})`,
		lastError: channel.lastError,
		serverId: server._id.toString(),
		serverName: server.name,
		to: owner.email,
		webUrl: options.webUrl,
	});
	if (options.email) {
		await options.email.send(message);
	} else if (options.logEmailsWithoutTransport) {
		log.info("channel-disabled email (no email transport)", {
			subject: message.subject,
			to: owner.email,
		});
	}
}
