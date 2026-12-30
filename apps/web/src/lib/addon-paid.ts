import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_SERVERS_ADDON_ID,
} from "@alchemy/shared/plan-addons";
import { PLAN_STORAGE_ADDON_ID } from "@alchemy/shared/plan-storage";

/** What the page after a checkout says about the add-on that was paid. */
const ADDON_PAID_TEXT: Readonly<Record<string, string>> = {
	[EXTRA_MEMORY_ADDON_ID]:
		"Your extra memory is added as soon as the payment is confirmed, usually within a minute. A running server restarts once for it.",
	[EXTRA_SERVERS_ADDON_ID]:
		"Your extra servers are added as soon as the payment is confirmed, usually within a minute. You can then create them from your server's page.",
	[PLAN_STORAGE_ADDON_ID]:
		"Your extra storage is added as soon as the payment is confirmed, usually within a minute.",
};

/** The text for the `addon` of the page's address; null: not an add-on. */
export function addonPaidText(addon: string | null): string | null {
	return addon ? (ADDON_PAID_TEXT[addon] ?? null) : null;
}
