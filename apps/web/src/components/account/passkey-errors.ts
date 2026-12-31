import {
	PASSKEY_ERROR_CODES,
	PASSKEY_LIMIT,
} from "@alchemy/shared/account-security";
import {
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";

import { ApiRequestError } from "@/lib/api-request";

import {
	type AuthClientError,
	securityErrorMessage,
} from "./security-settings";

const NOT_HERE = "Passkeys don't work on this address.";
const NO_CHECK =
	"This device can't be used: it has to check that it's you with a fingerprint, your face or a PIN.";

/**
 * What to say for a failed passkey step: the codes of the API, and those
 * the browser half gives (`@simplewebauthn/browser`).
 */
const MESSAGES: Record<string, string> = {
	[PASSKEY_ERROR_CODES.confirmationRequired]:
		"That took too long. Enter your password again.",
	[PASSKEY_ERROR_CODES.invalidName]: "Choose another name",
	[PASSKEY_ERROR_CODES.limitReached]: `An account can have ${PASSKEY_LIMIT} passkeys. Delete one you no longer use.`,
	[PASSKEY_ERROR_CODES.notVerified]: NO_CHECK,
	ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT:
		"This security key can't store passkeys.",
	ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT: NO_CHECK,
	ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED:
		"This device already has a passkey for your account.",
	ERROR_INVALID_DOMAIN: NOT_HERE,
	ERROR_INVALID_RP_ID: NOT_HERE,
	PASSKEY_NOT_FOUND: "That passkey was deleted from its account.",
	SESSION_NOT_FRESH:
		"You signed in more than a day ago. Sign out, sign in again and retry.",
};

/** The browser prompt was closed, refused or left until it ran out. */
const CANCELLED: ReadonlySet<string> = new Set([
	"AUTH_CANCELLED",
	"ERROR_CEREMONY_ABORTED",
	"ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
]);

/** The sentence for a failed change to the account's passkeys. */
export function passkeyErrorMessage(error: AuthClientError): string {
	const code = error.code ?? "";
	if (CANCELLED.has(code)) {
		return "No passkey was made. Try again when you're ready.";
	}
	return MESSAGES[code] ?? securityErrorMessage(error);
}

/** A failed passkey call as the error the account pages already handle. */
export function toPasskeyError(error: AuthClientError): ApiRequestError {
	return new ApiRequestError(
		error.status,
		error.code ?? "auth_error",
		passkeyErrorMessage(error)
	);
}

/** The sentence for a failed sign-in with a passkey. */
export function passkeySignInMessage(error: AuthClientError): string {
	const code = error.code ?? "";
	if (CANCELLED.has(code)) {
		return "No passkey was used. Try again, or sign in with your password.";
	}
	if (error.status === 429) {
		return "Too many tries. Wait a minute and try again.";
	}
	if (code === NETWORK_ERROR_CODE) {
		return NETWORK_ERROR_TEXT;
	}
	const known = MESSAGES[code];
	return known
		? `${known} Sign in with your password.`
		: "That passkey didn't work. Sign in with your password.";
}
