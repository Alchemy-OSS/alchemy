import {
	CreateNotificationChannelResponseSchema,
	NotificationChannelDtoSchema,
	NotificationChannelsResponseSchema,
	NotificationTestResponseSchema,
} from "./api";
import {
	NotificationChannelInputSchema,
	UpdateNotificationChannelInputSchema,
} from "./notifications";
import { type ApiRoute, Ok, route, SERVER_PATH as S } from "./openapi-route";

/** The notification channels of a server, listed after the members routes. */
export const NOTIFICATION_ROUTES: readonly ApiRoute[] = [
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/notifications`,
		response: NotificationChannelsResponseSchema,
		since: "v3",
		summary: "Notification channels",
		tag: "Notifications",
	}),
	route({
		access: "settings",
		agent: { secretFields: ["signingSecret"] },
		auth: "user",
		body: NotificationChannelInputSchema,
		method: "POST",
		path: `${S}/notifications`,
		response: CreateNotificationChannelResponseSchema,
		since: "v3",
		successStatus: 201,
		summary: "Add a channel",
		tag: "Notifications",
	}),
	route({
		access: "settings",
		auth: "user",
		body: UpdateNotificationChannelInputSchema,
		method: "PATCH",
		path: `${S}/notifications/{nid}`,
		response: NotificationChannelDtoSchema,
		since: "v3",
		summary: "Update a channel",
		tag: "Notifications",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "DELETE",
		path: `${S}/notifications/{nid}`,
		response: Ok,
		since: "v3",
		summary: "Delete a channel",
		tag: "Notifications",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "POST",
		path: `${S}/notifications/{nid}/test`,
		response: NotificationTestResponseSchema,
		since: "v3",
		summary: "Send a test notification",
		tag: "Notifications",
	}),
];
