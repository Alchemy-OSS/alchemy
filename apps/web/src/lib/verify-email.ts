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

/** The absolute address the verification link lands on, signed in. */
export function verificationCallbackURL(origin: string, path: string): string {
	return `${origin}${path}`;
}
