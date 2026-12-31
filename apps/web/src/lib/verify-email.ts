import type { Route } from "next";

/**
 * "Check your email" helpers (sign-up and sign-in). Better Auth allows 3
 * `/send-verification-email` calls a minute per IP, so the button waits
 * 30 seconds between sends.
 */
export const RESEND_COOLDOWN_SECONDS = 30;

/** Better Auth's code when a password sign-in hits an unverified address. */
export const EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED";

/** True for the sign-in error that should show "Check your email". */
export function isEmailNotVerified(
	error: { code?: string | null; status?: number } | null | undefined
): boolean {
	return error?.code === EMAIL_NOT_VERIFIED;
}

/** Plain words for a failed resend, or null to use the server's message. */
export function resendErrorMessage(status: number): string | null {
	if (status === 429) {
		return "Too many emails sent. Wait a minute and try again.";
	}
	return null;
}

/** What Better Auth adds to the page of a link it refused (`?error=`). */
const LINK_ERRORS: ReadonlySet<string> = new Set([
	"INVALID_TOKEN",
	"TOKEN_EXPIRED",
	"USER_NOT_FOUND",
]);

/** Said on the sign-in page after such a link (#300). */
export const LINK_FAILED_TEXT =
	"That link no longer works. Sign in, and if your email still needs to be verified we'll send you a new one.";

/**
 * The page to open after signing in, without the error a refused
 * verification link left in its address, and whether there was one.
 */
export function readLinkError(next: Route): { failed: boolean; next: Route } {
	const [path = "", search = ""] = next.split("?", 2);
	const params = new URLSearchParams(search);
	if (!LINK_ERRORS.has(params.get("error") ?? "")) {
		return { failed: false, next };
	}
	params.delete("error");
	const rest = params.toString();
	return { failed: true, next: (rest ? `${path}?${rest}` : path) as Route };
}

/** The absolute address the verification link lands on, signed in. */
export function verificationCallbackURL(origin: string, path: string): string {
	return `${origin}${path}`;
}
