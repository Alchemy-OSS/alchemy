/**
 * v5 B8: the API's email wiring. Sign-up verification, password reset,
 * invitation and notification emails go through useSend when
 * USESEND_API_KEY is set, else Resend; either needs EMAIL_FROM. Without a
 * key the production API can only write verification links to its log.
 */

/** Email variables passed through to the API unit. */
export const EMAIL_PASSTHROUGH = [
	"USESEND_API_KEY",
	"USESEND_URL",
	"RESEND_API_KEY",
	"EMAIL_FROM",
	"EMAIL_REPLY_TO",
] as const;

const set = (env: NodeJS.ProcessEnv, name: string): boolean =>
	Boolean(env[name]?.trim());

/** The plan-time warning about missing email wiring, or null when wired. */
export function emailLaunchWarning(env: NodeJS.ProcessEnv): string | null {
	if (!(set(env, "USESEND_API_KEY") || set(env, "RESEND_API_KEY"))) {
		return "Neither USESEND_API_KEY nor RESEND_API_KEY is set: the production API requires email verification but has no way to send it, so nobody can finish signing up. Set USESEND_API_KEY (with USESEND_URL for a self-hosted useSend) or RESEND_API_KEY, and EMAIL_FROM.";
	}
	if (!set(env, "EMAIL_FROM")) {
		return "EMAIL_FROM is not set: the API sends no email without a sender, so nobody can finish signing up. Set it to an address of a domain verified in useSend or Resend.";
	}
	return null;
}
