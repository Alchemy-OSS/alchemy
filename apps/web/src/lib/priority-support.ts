import {
	type PrioritySupportDto,
	prioritySupportSubject,
} from "@alchemy/shared/priority-support";

import { isReleased } from "@alchemy/shared/release";

import { formatDateTime } from "@/lib/panel/format";

/**
 * Pure helpers of the Priority support row (Account > Add-ons) and of the
 * support contact, which carries the priority mark for a marked account.
 */

/**
 * Whether priority support is released (catalog status, read through
 * `@alchemy/shared/release`). Until it is, the account Add-ons page, its
 * nav links, the operator card and the priority mark are not shown, and
 * nothing asks the API about it.
 */
export const PRIORITY_SUPPORT_RELEASED = isReleased("priority-support");

/** Subject of a support e-mail written from the support page. */
export const SUPPORT_EMAIL_SUBJECT = "Support request";

/**
 * `mailto:` link of the support address. A marked account's e-mail opens
 * with the priority subject prefix; others get the plain address.
 */
export function supportEmailHref(email: string, marked: boolean): string {
	if (!marked) {
		return `mailto:${email}`;
	}
	const subject = prioritySupportSubject(SUPPORT_EMAIL_SUBJECT, true);
	return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

/** One plain sentence on the state of the add-on for the account. */
export function prioritySupportStatusText(
	state: PrioritySupportDto,
	timeZone: string
): string {
	const until = state.paidUntil
		? formatDateTime(state.paidUntil, timeZone)
		: null;
	if (state.on && state.payWith === "plan") {
		return "On. Paid with your plan.";
	}
	if (state.on && state.marked && until) {
		return `On. Paid with credits until ${until}, then renewed each month.`;
	}
	if (state.on) {
		return "Payment needed. Add credits to keep your requests marked priority.";
	}
	if (state.marked && until) {
		return `Off. Your requests stay marked priority until ${until}.`;
	}
	return state.offered ? "Off." : "Not offered on this platform.";
}

/** Whether the account may switch it on now (offered, and off). */
export function canSwitchOn(state: PrioritySupportDto): boolean {
	return state.offered && !state.on;
}
