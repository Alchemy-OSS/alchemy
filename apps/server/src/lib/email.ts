import {
	ALCHEMY_WEB_URL,
	type EmailBrand,
	resolveEmailBrand,
} from "@alchemy/email/components/brand";
import {
	createEmailProvider,
	type EmailProvider,
	type EmailProviderOptions,
} from "@alchemy/email/lib/provider";
import type { RenderedEmail } from "@alchemy/email/lib/render";
import { renderOwnershipTransfer } from "@alchemy/email/templates/ownership-transfer";
import { renderPasswordReset } from "@alchemy/email/templates/password-reset";
import { renderServerInvite } from "@alchemy/email/templates/server-invite";
import { renderVerifyEmail } from "@alchemy/email/templates/verify-email";
import { type Brand, isUpstreamBrand } from "@alchemy/shared/branding";

import type { EmailConfig } from "../config-email";
import { brandedSender, serverBrand } from "./brand";
import { createLogger, errorMessage } from "./logger";

const log = createLogger("email");

/** useSend's hosted API; the `usesend-js` SDK falls back to it too. */
export const USESEND_DEFAULT_URL = "https://app.usesend.com";
const SEND_TIMEOUT_MS = 10_000;

export interface EmailMessage {
	html: string;
	/**
	 * Stable key of this one email (`emailKey` of `@alchemy/email`), so a
	 * retried send is delivered once. Never a raw token or link.
	 */
	idempotencyKey?: string;
	subject: string;
	/** Template name for logs. */
	template?: string;
	text: string;
	to: string;
}

export interface EmailTransport {
	send: (message: EmailMessage) => Promise<boolean>;
}

/** Test seams of the provider (sleep, jitter, deadline). */
export type ProviderSeams = Pick<
	EmailProviderOptions,
	"random" | "sleep" | "timeoutMs"
>;

/**
 * An `EmailTransport` over the shared `@alchemy/email` provider: 10 s
 * deadline, up to 3 tries on network errors, 5xx and 429 (Retry-After
 * honoured), an Idempotency-Key per email, redacted logs. The key only
 * ever goes into the header, never a log.
 */
function providerTransport(provider: EmailProvider): EmailTransport {
	return {
		async send(message) {
			const result = await provider.send(message);
			return result.ok;
		},
	};
}

function providerOptions(
	from: string,
	replyTo: string | null,
	fetchImpl: typeof fetch,
	seams: ProviderSeams
): Omit<EmailProviderOptions, "apiKey"> {
	return {
		fetch: fetchImpl,
		// BRAND_EMAIL_SENDER_NAME, when set, replaces the display name.
		from: brandedSender(from),
		logger: log,
		replyTo,
		...seams,
	};
}

/**
 * Resend transport. Returns null when not configured; callers then show the
 * link to the user instead.
 */
export function createResendTransport(
	apiKey: string | null,
	from: string | null,
	fetchImpl: typeof fetch = fetch,
	replyTo: string | null = null,
	seams: ProviderSeams = {}
): EmailTransport | null {
	if (!(apiKey && from)) {
		return null;
	}
	return providerTransport(
		createEmailProvider({
			...providerOptions(from, replyTo, fetchImpl, seams),
			apiKey,
			provider: "resend",
		})
	);
}

/**
 * useSend transport (self-hosted, Resend-compatible API), configured like
 * our other projects: USESEND_API_KEY, USESEND_URL, EMAIL_FROM and
 * EMAIL_REPLY_TO. Sends `POST <USESEND_URL>/api/v1/emails`; success is 200
 * with `{ emailId }`. Without USESEND_URL it uses useSend's hosted API, the
 * documented default for self-hosters (the package's own default is A
 * Major's instance, which a self-hoster's key must never be sent to).
 * Returns null when not configured.
 */
export function createUseSendTransport(
	apiKey: string | null,
	baseUrl: string | null,
	from: string | null,
	fetchImpl: typeof fetch = fetch,
	replyTo: string | null = null,
	seams: ProviderSeams = {}
): EmailTransport | null {
	if (!(apiKey && from)) {
		return null;
	}
	return providerTransport(
		createEmailProvider({
			...providerOptions(from, replyTo, fetchImpl, seams),
			apiKey,
			provider: "usesend",
			url: baseUrl ?? USESEND_DEFAULT_URL,
		})
	);
}

export interface EmailTransportConfig extends EmailConfig {
	e2e: { mailSinkUrl: string | null };
}

/**
 * The API's mail transport: the e2e sink when set (refused in production),
 * else useSend when USESEND_API_KEY and EMAIL_FROM are set, else Resend when
 * RESEND_API_KEY and EMAIL_FROM are set, else null (the senders then log
 * links outside production).
 */
export function createEmailTransport(
	config: EmailTransportConfig,
	fetchImpl: typeof fetch = fetch,
	seams: ProviderSeams = {}
): EmailTransport | null {
	if (config.e2e.mailSinkUrl) {
		return createMailSinkTransport(config.e2e.mailSinkUrl, fetchImpl);
	}
	return (
		createUseSendTransport(
			config.useSendApiKey,
			config.useSendUrl,
			config.emailFrom,
			fetchImpl,
			config.emailReplyTo,
			seams
		) ??
		createResendTransport(
			config.resendApiKey,
			config.emailFrom,
			fetchImpl,
			config.emailReplyTo,
			seams
		)
	);
}

/**
 * v5 e2e seam (E2E_MAIL_SINK_URL, refused in production): every email is
 * POSTed as JSON (`{ to, subject, text, html }`) to a local sink the e2e
 * suite reads verification and invite links from.
 */
export function createMailSinkTransport(
	url: string,
	fetchImpl: typeof fetch = fetch
): EmailTransport {
	return {
		async send(message) {
			try {
				const response = await fetchImpl(url, {
					body: JSON.stringify({
						html: message.html,
						subject: message.subject,
						text: message.text,
						to: message.to,
					}),
					headers: { "Content-Type": "application/json" },
					method: "POST",
					signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
				});
				return response.ok;
			} catch (error) {
				log.warn("mail sink unreachable", { error: errorMessage(error) });
				return false;
			}
		},
	};
}

/** The `BRAND_*` fields an email uses; only the name is required. */
export type EmailBrandSource = Pick<Brand, "name"> &
	Partial<Pick<Brand, "logoDarkUrl" | "logoUrl" | "supportUrl">>;

/**
 * The `@alchemy/email` brand of this deployment: the loaded `BRAND_*` name,
 * logos and support page, with site paths resolved on `webUrl`
 * (PUBLIC_WEB_URL). The upstream brand gets Alchemy's logo; a white-label
 * brand without BRAND_LOGO_URL gets a text wordmark.
 */
export function emailBrand(
	brand: EmailBrandSource = serverBrand(),
	webUrl: string = ALCHEMY_WEB_URL
): EmailBrand {
	return resolveEmailBrand({
		logoDarkUrl: brand.logoDarkUrl ?? null,
		logoUrl: brand.logoUrl ?? null,
		name: brand.name,
		supportUrl: brand.supportUrl ?? null,
		upstream: isUpstreamBrand(brand),
		webUrl,
	});
}

/** A rendered `@alchemy/email` template, addressed. */
export function addressed(rendered: RenderedEmail, to: string): EmailMessage {
	return {
		html: rendered.html,
		subject: rendered.subject,
		template: rendered.template,
		text: rendered.text,
		to,
	};
}

interface LinkEmailInput {
	to: string;
	url: string;
	/** PUBLIC_WEB_URL, for the logo and footer links. */
	webUrl?: string;
}

/** Invitation email (F5). */
export async function inviteEmail(
	input: LinkEmailInput & { inviterName: string; serverName: string },
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderServerInvite({
		acceptUrl: input.url,
		brand: emailBrand(brand, input.webUrl),
		inviterName: input.inviterName,
		serverName: input.serverName,
	});
	return addressed(rendered, input.to);
}

/** Sent to the member a server's owner wants to hand the server to. */
export async function transferEmail(
	input: LinkEmailInput & { ownerName: string; serverName: string },
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderOwnershipTransfer({
		brand: emailBrand(brand, input.webUrl),
		ownerName: input.ownerName,
		serverName: input.serverName,
		settingsUrl: input.url,
	});
	return addressed(rendered, input.to);
}

/** Email address verification (sign-up, invite acceptance). */
export async function verificationEmail(
	input: LinkEmailInput & { name: string },
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderVerifyEmail({
		brand: emailBrand(brand, input.webUrl),
		name: input.name,
		verifyUrl: input.url,
	});
	return addressed(rendered, input.to);
}

/**
 * Better Auth verification sender over `transport`. Without a transport,
 * development logs the link (so local sign-ups can be verified) and other
 * environments return null, which leaves email verification off.
 */
export function createVerificationSender(
	transport: EmailTransport | null,
	nodeEnv: "development" | "production" | "test",
	webUrl?: string
):
	| ((email: {
			url: string;
			user: { email: string; name: string };
	  }) => Promise<void>)
	| null {
	if (transport) {
		return async ({ url, user }) => {
			const sent = await transport.send(
				await verificationEmail({
					name: user.name,
					to: user.email,
					url,
					webUrl,
				})
			);
			if (!sent) {
				throw new Error("Could not send the verification email");
			}
		};
	}
	if (nodeEnv === "development") {
		return ({ url, user }) => {
			log.info("email verification link (no email transport)", {
				to: user.email,
				url,
			});
			return Promise.resolve();
		};
	}
	return null;
}

/** v6 U6: password reset mail (the link expires after an hour). */
export async function passwordResetEmail(
	input: LinkEmailInput & { name: string },
	brand: EmailBrandSource = serverBrand()
): Promise<EmailMessage> {
	const rendered = await renderPasswordReset({
		brand: emailBrand(brand, input.webUrl),
		name: input.name,
		resetUrl: input.url,
	});
	return addressed(rendered, input.to);
}

/**
 * v6 U6: Better Auth password reset sender over `transport` (the
 * verification mailer). Without a transport, environments other than
 * production log the link (so local accounts can be recovered); production
 * returns null, which `createAuth` refuses.
 */
export function createPasswordResetSender(
	transport: EmailTransport | null,
	nodeEnv: "development" | "production" | "test",
	webUrl?: string
):
	| ((email: {
			url: string;
			user: { email: string; name: string };
	  }) => Promise<void>)
	| null {
	if (transport) {
		return async ({ url, user }) => {
			const sent = await transport.send(
				await passwordResetEmail({
					name: user.name,
					to: user.email,
					url,
					webUrl,
				})
			);
			if (!sent) {
				throw new Error("Could not send the password reset email");
			}
		};
	}
	if (nodeEnv !== "production") {
		return ({ url, user }) => {
			log.info("password reset link (no email transport)", {
				to: user.email,
				url,
			});
			return Promise.resolve();
		};
	}
	return null;
}
