import type { AccountDeletionStatusDto } from "@alchemy/shared/account-deletion";
import {
	ACCOUNT_DELETION_GRACE_DAYS,
	deletionConfirmationMatches,
} from "@alchemy/shared/account-deletion";
import { ACCOUNT_EXPORT_ACTIVITY_MAX } from "@alchemy/shared/account-export";
import type { AccountDto } from "@alchemy/shared/api";
import { LEGAL_VERSION, type SignUpConsent } from "@alchemy/shared/legal";

import { errorMessage } from "@/lib/errors";
import { routes } from "@/lib/routes";

/**
 * Account-level v5 flows: sign-up consent and re-consent (B6), data export
 * and deletion with a grace period (H7).
 */

/** Extra Better Auth `signUp.email` fields once the checkbox is ticked. */
export function signUpConsentFields(): SignUpConsent {
	return { acceptTerms: true, termsVersion: LEGAL_VERSION };
}

/**
 * Whether to show the re-consent dialog: the API says consent is required
 * (terms changed, or never accepted). Absent `consent` (older API) never
 * prompts.
 */
export function consentPromptNeeded(
	account: Pick<AccountDto, "consent"> | undefined
): boolean {
	return account?.consent?.required === true;
}

/**
 * Routes that stay reachable while consent is pending: the legal texts plus
 * the exit paths (data export, account deletion, support). The API only
 * gates create and pay paths on consent, so these never need it.
 */
export const CONSENT_EXEMPT_PREFIXES = [
	"/legal",
	routes.accountData,
	routes.support,
] as const;

function consentExemptPath(pathname: string): boolean {
	return CONSENT_EXEMPT_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
	);
}

export type ConsentNotice = "dialog" | "banner" | null;

/**
 * How to ask for pending consent: the dialog, a persistent banner (after the
 * user chose "Not now", or on an exempt route), or nothing. Never blocks
 * stopping or deleting servers, exporting data or deleting the account.
 * `reviewing` is the user asking for the dialog from the banner: it opens
 * on every route, the exempt ones too.
 */
export function consentNotice(input: {
	account: Pick<AccountDto, "consent"> | undefined;
	dismissed: boolean;
	pathname: string;
	reviewing?: boolean;
}): ConsentNotice {
	if (!consentPromptNeeded(input.account)) {
		return null;
	}
	if (input.reviewing) {
		return "dialog";
	}
	if (input.dismissed || consentExemptPath(input.pathname)) {
		return "banner";
	}
	return "dialog";
}

/**
 * Notice copy while consent is pending, after its title: the short line the
 * toast shows, and what stays possible without accepting, which the dialog
 * says (the toast is too small for it).
 */
export const CONSENT_BANNER_LEAD = "Accept them to create or pay for servers.";
export const CONSENT_BANNER_MORE =
	"You can still stop or delete servers, export your data or delete your account.";
export const CONSENT_BANNER_TEXT = `${CONSENT_BANNER_LEAD} ${CONSENT_BANNER_MORE}`;

/** The banner's title: the terms changed, or were never accepted. */
export function consentBannerTitle(kind: "updated" | "first"): string {
	return kind === "updated" ? "Updated terms" : "Our terms";
}

/** Whether the user accepted an earlier version (re-consent) or none yet. */
export function consentPromptKind(
	account: Pick<AccountDto, "consent">
): "updated" | "first" {
	return account.consent?.termsVersion ? "updated" : "first";
}

/** A scheduled deletion, or null (none, or an older API). */
export function scheduledDeletion(
	account: Pick<AccountDto, "deletion"> | undefined
): AccountDeletionStatusDto | null {
	return account?.deletion?.state === "scheduled" ? account.deletion : null;
}

/** Whole days until the purge (never negative). */
export function daysUntilPurge(
	status: Pick<AccountDeletionStatusDto, "purgeAt">,
	now: number = Date.now()
): number {
	if (!status.purgeAt) {
		return 0;
	}
	return Math.max(
		0,
		Math.ceil((Date.parse(status.purgeAt) - now) / 86_400_000)
	);
}

/** Banner text for a scheduled deletion. */
export function deletionBannerText(
	status: Pick<AccountDeletionStatusDto, "pendingServerTeardowns" | "purgeAt">,
	now: number = Date.now()
): string {
	const days = daysUntilPurge(status, now);
	const when =
		days === 0 ? "within a day" : `in ${days} day${days === 1 ? "" : "s"}`;
	const teardown =
		status.pendingServerTeardowns > 0
			? ` ${status.pendingServerTeardowns} server${status.pendingServerTeardowns === 1 ? " is" : "s are"} still being removed.`
			: "";
	return `Your account and its data are deleted ${when}. You can cancel until then; deleted servers and canceled subscriptions are not restored.${teardown}`;
}

/** Whether the typed confirmation matches the account email. */
export function deletionConfirmed(typed: string, email: string): boolean {
	return typed.trim() !== "" && deletionConfirmationMatches(typed, email);
}

/** The deletion is scheduled; the API goes on with the rest by itself (#224). */
export const DELETION_UNFINISHED_TEXT =
	"Account deletion scheduled. Some access is not removed yet. That happens automatically.";

/**
 * What to say when a request for deletion failed. `account` is what the API
 * says after it: a request can fail once the deletion is scheduled already.
 */
export function deletionFailure(
	error: unknown,
	account: Pick<AccountDto, "deletion"> | undefined
): { scheduled: boolean; text: string } {
	return scheduledDeletion(account)
		? { scheduled: true, text: DELETION_UNFINISHED_TEXT }
		: {
				scheduled: false,
				text: `Could not delete the account: ${errorMessage(error)}`,
			};
}

/** Grace period sentence for the delete dialog. */
export function gracePeriodText(
	days: number = ACCOUNT_DELETION_GRACE_DAYS
): string {
	return `Your data is purged after ${days} days. Until then you can sign in and cancel the deletion.`;
}

/** What the JSON export leaves out, shown with its button (#222). */
export const EXPORT_LIMIT_TEXT = `It has your newest ${ACCOUNT_EXPORT_ACTIVITY_MAX.toLocaleString("en-US")} activity entries.`;

const UNSAFE_FILE_CHARS = /[^A-Za-z0-9_-]/g;

/** File name of the JSON export download. */
export function exportFileName(userId: string, now: Date = new Date()): string {
	const day = now.toISOString().slice(0, 10);
	const safeId = userId.replace(UNSAFE_FILE_CHARS, "");
	return `alchemy-account-${safeId || "export"}-${day}.json`;
}
