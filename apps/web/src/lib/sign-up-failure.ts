import {
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
} from "@alchemy/shared/signups-paused";

/**
 * What the sign-up form shows when the account was not created and the
 * answer says nothing a person can act on: no answer at all (offline, or an
 * edge block page without CORS headers, which makes `fetch` throw), a body
 * that is not JSON (an HTML 403 or 502 page), or a server error.
 */
export const SIGN_UP_FAILED_TEXT =
	"We could not create your account. Try again in a minute.";

/**
 * A failed sign-up as Better Auth's client reports it: the JSON body spread
 * into the object (`code` and `message` from Better Auth, or the API's
 * `{ error: { code, message } }`), plus `status` and `statusText`.
 */
export interface SignUpFailure {
	code?: unknown;
	error?: unknown;
	message?: unknown;
	status?: unknown;
	statusText?: unknown;
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The API's own `{ error: { code, message } }` inside the failure, if any. */
function apiError(
	failure: SignUpFailure
): { code: string | null; message: string | null } | null {
	const { error } = failure;
	if (typeof error !== "object" || error === null) {
		return null;
	}
	const { code, message } = error as { code?: unknown; message?: unknown };
	return { code: text(code), message: text(message) };
}

/**
 * The sentence the sign-up form shows for a failed sign-up. A readable
 * refusal (address taken, weak password, `signups_paused`) keeps its
 * message; anything else shows {@link SIGN_UP_FAILED_TEXT}, never a status
 * text such as "Forbidden" and never an empty form.
 */
export function signUpFailureText(
	failure: SignUpFailure | null | undefined
): string {
	if (!failure) {
		return SIGN_UP_FAILED_TEXT;
	}
	const nested = apiError(failure);
	const code = nested?.code ?? text(failure.code);
	if (code === SIGNUPS_PAUSED_CODE) {
		return SIGNUPS_PAUSED_MESSAGE;
	}
	const status = typeof failure.status === "number" ? failure.status : 0;
	if (status === 0 || status >= 500 || code === null) {
		return SIGN_UP_FAILED_TEXT;
	}
	return nested?.message ?? text(failure.message) ?? SIGN_UP_FAILED_TEXT;
}
