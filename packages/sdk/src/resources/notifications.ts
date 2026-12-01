import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Notifications extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/notifications", {
			...options,
			params: { id },
		});
	}

	/**
	 * Add a Discord, Slack, email or webhook channel. For a webhook the
	 * answer carries the signing secret once; keep it for
	 * {@link verifyWebhook}.
	 */
	create(
		id: string,
		body: Schemas["NotificationChannelInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/notifications", {
			...options,
			body,
			params: { id },
		});
	}

	update(
		id: string,
		channelId: string,
		body: Schemas["UpdateNotificationChannelInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}/notifications/{nid}", {
			...options,
			body,
			params: { id, nid: channelId },
		});
	}

	delete(id: string, channelId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/notifications/{nid}",
			{
				...options,
				params: { id, nid: channelId },
			}
		);
	}

	/** Send a test delivery to the channel. */
	test(id: string, channelId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/notifications/{nid}/test",
			{ ...options, params: { id, nid: channelId } }
		);
	}
}
