import type { PublicWakeResponse } from "@alchemy/shared/public-status";
import type { WakeLinkDto, WakeLinkStatusDto } from "@alchemy/shared/wake-link";

import { request } from "@/lib/api-request";
import { READY_IN } from "@/lib/copy";
import { queryKeys } from "@/lib/query-keys";

/** API calls and copy of the private wake link (#49). */

export const wakeLinkKey = (id: string) =>
	[...queryKeys.server(id), "wake-link"] as const;

const path = (id: string) => `/servers/${id}/wake-link`;

export const wakeLinkApi = {
	/** A new link; the old one stops working. */
	create: (id: string) => request<WakeLinkDto>("POST", path(id)),
	get: (id: string) => request<WakeLinkDto>("GET", path(id)),
	remove: (id: string) => request<WakeLinkDto>("DELETE", path(id)),
	/** What a visitor does: no session is sent. */
	wake: (token: string, turnstileToken?: string) =>
		request<PublicWakeResponse>(
			"POST",
			`/public/wake/${encodeURIComponent(token)}`,
			turnstileToken ? { turnstileToken } : {},
			{ credentials: "omit" }
		),
};

/** One sentence on the wake page about what the server does now. */
export function wakePageText(
	status: Pick<WakeLinkStatusDto, "state" | "wake">
): string {
	switch (status.state) {
		case "online":
			return "Up and running. You can join now.";
		case "sleeping":
			return status.wake.available
				? `Asleep because nobody was playing. Wake it up, then join. It is ready in ${READY_IN}.`
				: "Asleep, and it cannot be woken from here right now. Ask the owner.";
		case "starting":
		case "waking":
			return `Getting ready. This takes ${READY_IN}. This page updates itself.`;
		default:
			return "Not running right now. Ask the owner.";
	}
}
