import { blank } from "./config-values";
import type { CoercedEnvSchema } from "./env";

/**
 * Mail settings. useSend wins over Resend when both keys are set; either
 * one needs EMAIL_FROM. Without a key and a sender the API sends no email
 * (outside production it logs verification and reset links instead).
 */
export interface EmailConfig {
	/** Sender of every email, e.g. "Alchemy <noreply@example.com>". */
	emailFrom: string | null;
	/** Reply-to address of every email (EMAIL_REPLY_TO); null = none. */
	emailReplyTo: string | null;
	/** Resend API key, used when `useSendApiKey` is unset. */
	resendApiKey: string | null;
	/** useSend API key (self-hosted, Resend-compatible API). */
	useSendApiKey: string | null;
	/** useSend base URL (USESEND_URL); null = useSend's hosted API. */
	useSendUrl: string | null;
}

export function parseEmailConfig(
	env: Pick<
		CoercedEnvSchema,
		| "EMAIL_FROM"
		| "EMAIL_REPLY_TO"
		| "RESEND_API_KEY"
		| "USESEND_API_KEY"
		| "USESEND_URL"
	>
): EmailConfig {
	return {
		emailFrom: blank(env.EMAIL_FROM),
		emailReplyTo: blank(env.EMAIL_REPLY_TO),
		resendApiKey: blank(env.RESEND_API_KEY),
		useSendApiKey: blank(env.USESEND_API_KEY),
		useSendUrl: blank(env.USESEND_URL),
	};
}
