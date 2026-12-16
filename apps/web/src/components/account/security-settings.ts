import {
	EMAIL_CHANGE_ERROR_CODES,
	type EmailChangeResult,
	type SecurityOptionsDto,
} from "@alchemy/shared/account-security";

import { ApiRequestError } from "@/lib/api-request";
import { authErrorMessage } from "@/lib/auth-form";

import type { EmailChangeBlock } from "./email-section";

/** The error half of a Better Auth client answer. */
export interface AuthClientError {
	code?: string;
	message?: string | null;
	status: number;
	statusText?: string | null;
}

const NO_PASSWORD = "This account has no password yet. Reload the page.";

/** What the form says for an answer from the auth API, by error code. */
const MESSAGES: Record<string, string> = {
	CREDENTIAL_ACCOUNT_NOT_FOUND: NO_PASSWORD,
	[EMAIL_CHANGE_ERROR_CODES.passwordNotSet]: NO_PASSWORD,
	[EMAIL_CHANGE_ERROR_CODES.unavailable]:
		"This site can't send email right now, so your address can't be changed.",
	INVALID_PASSWORD: "That is not your current password",
};

/** The sentence shown under the field for a refused change. */
export function securityErrorMessage(error: AuthClientError): string {
	if (error.status === 429) {
		return "Too many tries. Wait a few minutes and try again.";
	}
	if (error.status === 401) {
		return "You are signed out. Sign in and try again.";
	}
	return (error.code && MESSAGES[error.code]) || authErrorMessage(error);
}

/** A failed auth call as the error the account pages already handle. */
export function toSecurityError(error: AuthClientError): ApiRequestError {
	return new ApiRequestError(
		error.status,
		error.code ?? "auth_error",
		securityErrorMessage(error)
	);
}

/** Why the email section offers no change, if so. */
export function emailChangeBlock(
	options: SecurityOptionsDto
): EmailChangeBlock | null {
	if (!options.emailChange) {
		return "no-mail";
	}
	return options.hasPassword ? null : "no-password";
}

/** The result a mailed link put in the address, or null. */
export function parseEmailChangeResult(
	value: string | null
): EmailChangeResult | null {
	return value === "done" || value === "invalid" ? value : null;
}
