import { renderChannelDisabled } from "@alchemy/email/templates/channel-disabled";
import { renderServerNotification } from "@alchemy/email/templates/server-notification";
import type { Brand } from "@alchemy/shared/branding";
import {
	NOTIFICATION_EVENT_INFO,
	NOTIFICATION_SEVERITY_COLORS,
	type NotificationEvent,
	type NotificationPayload,
	type NotificationSeverity,
} from "@alchemy/shared/notifications";

import { serverBrand } from "../lib/brand";
import {
	addressed,
	type EmailBrandSource,
	type EmailMessage,
	emailBrand,
} from "../lib/email";

/** What happened, before it is addressed to a channel. */
export interface NotificationEventInput {
	data: Record<string, unknown>;
	event: NotificationEvent;
	message: string;
	occurredAt: Date;
	server: { id: string; name: string };
	/** Overrides the event's default severity (e.g. `disk.low` at 98%). */
	severity?: NotificationSeverity;
	test?: boolean;
}

const DISCORD_DESCRIPTION_MAX = 4000;
const DISCORD_FIELD_MAX = 1024;

/** The webhook body (also the source for Discord and email). */
export function buildPayload(
	id: string,
	input: NotificationEventInput
): NotificationPayload {
	const info = NOTIFICATION_EVENT_INFO[input.event];
	return {
		data: input.data,
		event: input.event,
		id,
		message: input.message,
		occurredAt: input.occurredAt.toISOString(),
		server: input.server,
		severity: input.severity ?? info.severity,
		test: input.test === true,
		title: `${input.test ? "[Test] " : ""}${info.label}: ${input.server.name}`,
		version: 1,
	};
}

/** Panel link of a server. */
export function panelUrl(webUrl: string, serverId: string): string {
	return `${webUrl}/servers/${encodeURIComponent(serverId)}`;
}

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Discord execute-webhook body: one embed coloured by severity, no mentions. */
export function discordBody(
	payload: NotificationPayload,
	webUrl: string,
	brand: Pick<Brand, "name"> = serverBrand()
): Record<string, unknown> {
	const info = NOTIFICATION_EVENT_INFO[payload.event];
	const product = brand.name;
	return {
		allowed_mentions: { parse: [] },
		embeds: [
			{
				color: NOTIFICATION_SEVERITY_COLORS[payload.severity],
				description: clip(payload.message, DISCORD_DESCRIPTION_MAX),
				fields: [
					{
						inline: true,
						name: "Server",
						value: clip(payload.server.name, DISCORD_FIELD_MAX),
					},
					{ inline: true, name: "Event", value: info.label },
				],
				footer: {
					text: payload.test ? `${product} · test notification` : product,
				},
				timestamp: payload.occurredAt,
				title: clip(payload.title, 256),
				url: panelUrl(webUrl, payload.server.id),
			},
		],
		username: product,
	};
}

/** Email rendering of a notification (`@alchemy/email` server-notification). */
export async function notificationEmail(
	to: string,
	payload: NotificationPayload,
	webUrl: string,
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderServerNotification({
		brand: emailBrand(brand, webUrl),
		eventLabel: NOTIFICATION_EVENT_INFO[payload.event].label,
		message: payload.message,
		occurredAt: new Date(payload.occurredAt),
		panelUrl: panelUrl(webUrl, payload.server.id),
		serverName: payload.server.name,
		severity: payload.severity,
		test: payload.test,
	});
	// The payload's title stays the subject, as webhooks and Discord show it.
	return { ...addressed(rendered, to), subject: payload.title };
}

/** Email to the owner when a channel was disabled after repeated failures. */
export async function channelDisabledEmail(
	input: {
		channelLabel: string;
		lastError: string | null;
		serverId: string;
		serverName: string;
		to: string;
		webUrl: string;
	},
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderChannelDisabled({
		brand: emailBrand(brand, input.webUrl),
		channelLabel: input.channelLabel,
		lastError: input.lastError,
		serverName: input.serverName,
		settingsUrl: `${panelUrl(input.webUrl, input.serverId)}/settings`,
	});
	return addressed(rendered, input.to);
}
