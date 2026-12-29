import type {
	AccountWebhookDelivery,
	AccountWebhookEvent,
} from "@alchemy/shared/account-webhook";
import {
	isValidNotificationTarget,
	NOTIFICATION_TARGET_MAX_CHARS,
} from "@alchemy/shared/notifications";

/** What each account webhook event is called in the list of deliveries. */
export const EVENT_LABELS: Record<AccountWebhookEvent, string> = {
	"billing.canceled": "Plan canceled",
	"billing.paid": "Payment received",
	"billing.past_due": "Renewal payment failed",
	"billing.refunded": "Payment refunded",
	"billing.renewed": "Plan renewed",
	"server.created": "Server created",
	"server.deleted": "Server deleted",
	"server.deployed": "Server up for the first time",
	"server.suspended": "Server suspended",
};

/** Why `url` can't be the webhook's address, or null when it can. */
export function accountWebhookUrlProblem(url: string): string | null {
	const trimmed = url.trim();
	if (!trimmed) {
		return "Enter the URL of your endpoint";
	}
	if (trimmed.length > NOTIFICATION_TARGET_MAX_CHARS) {
		return `Use a URL of at most ${NOTIFICATION_TARGET_MAX_CHARS} characters`;
	}
	return isValidNotificationTarget("webhook", trimmed)
		? null
		: "Enter a full URL that starts with https://";
}

export interface DeliveryStatusView {
	label: string;
	variant: "destructive" | "outline";
}

/** The badge of a delivery. */
export function deliveryStatusView(
	delivery: Pick<AccountWebhookDelivery, "attempts" | "status">
): DeliveryStatusView {
	if (delivery.status === "sent") {
		return { label: "Delivered", variant: "outline" };
	}
	if (delivery.status === "failed") {
		return { label: "Failed", variant: "destructive" };
	}
	return {
		label: delivery.attempts > 0 ? "Retrying" : "Waiting",
		variant: "outline",
	};
}

/** The time of the next try has come: it goes out any second now. */
export function isTryDue(nextAttemptAt: string, now = Date.now()): boolean {
	return new Date(nextAttemptAt).getTime() <= now;
}

/** Servers the list says are deleted: they have no page to link to. */
export function deletedServerIds(
	deliveries: readonly Pick<AccountWebhookDelivery, "event" | "serverId">[]
): ReadonlySet<string> {
	return new Set(
		deliveries
			.filter(({ event }) => event === "server.deleted")
			.map(({ serverId }) => serverId)
	);
}
