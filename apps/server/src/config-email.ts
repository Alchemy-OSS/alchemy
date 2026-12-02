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
		"EMAIL_FROM" | "RESEND_API_KEY" | "USESEND_API_KEY" | "USESEND_URL"
	>
): EmailConfig {
	return {
		emailFrom: blank(env.EMAIL_FROM),
		resendApiKey: blank(env.RESEND_API_KEY),
		useSendApiKey: blank(env.USESEND_API_KEY),
		useSendUrl: blank(env.USESEND_URL),
	};
}
