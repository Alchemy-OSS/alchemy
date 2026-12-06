import {
	createEmailProvider,
	type EmailProvider,
	type EmailProviderOptions,
} from "@alchemy/email/lib/provider";
import type { Brand } from "@alchemy/shared/branding";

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

const HTML_ESCAPES: Record<string, string> = {
	"'": "&#39;",
	'"': "&quot;",
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
};
const HTML_SPECIAL = /[&<>"']/g;

export function escapeHtml(text: string): string {
	return text.replace(HTML_SPECIAL, (char) => HTML_ESCAPES[char] ?? char);
}

const STARTS_WITH_VOWEL = /^[aeiou]/i;

/** "an" before a vowel ("an Alchemy account"), else "a". */
function indefiniteArticle(word: string): string {
	return STARTS_WITH_VOWEL.test(word) ? "an" : "a";
}

/** Invitation email body (F5). */
export function inviteEmail(
	input: {
		inviterName: string;
		serverName: string;
		to: string;
		url: string;
	},
	brand: Pick<Brand, "name"> = serverBrand()
): EmailMessage {
	const product = brand.name;
	const subject = `${input.inviterName} invited you to "${input.serverName}"`;
	const text = `${input.inviterName} invited you to help manage the game server "${input.serverName}" on ${product}.\n\nAccept the invitation: ${input.url}\n\nThe link expires in 7 days. If you did not expect this email you can ignore it.`;
	const html = `<p>${escapeHtml(input.inviterName)} invited you to help manage the game server <strong>${escapeHtml(input.serverName)}</strong> on ${escapeHtml(product)}.</p><p><a href="${escapeHtml(input.url)}">Accept the invitation</a></p><p>The link expires in 7 days. If you did not expect this email you can ignore it.</p>`;
	return { html, subject, text, to: input.to };
}

/** Sent to the member a server's owner wants to hand the server to. */
export function transferEmail(input: {
	ownerName: string;
	serverName: string;
	to: string;
	url: string;
}): EmailMessage {
	const subject = `${input.ownerName} wants to make you the owner of "${input.serverName}"`;
	const text = `${input.ownerName} wants to hand the game server "${input.serverName}" on Alchemy over to you. Nothing changes until you accept.\n\nSign in and open the server's settings to accept or decline: ${input.url}\n\nThe offer expires in 7 days. If you did not expect this email you can ignore it.`;
	const html = `<p>${escapeHtml(input.ownerName)} wants to hand the game server <strong>${escapeHtml(input.serverName)}</strong> on Alchemy over to you. Nothing changes until you accept.</p><p><a href="${escapeHtml(input.url)}">Open the server's settings</a> to accept or decline.</p><p>The offer expires in 7 days. If you did not expect this email you can ignore it.</p>`;
	return { html, subject, text, to: input.to };
}

/** Email address verification body (sign-up, invite acceptance). */
export function verificationEmail(
	input: {
		name: string;
		to: string;
		url: string;
	},
	brand: Pick<Brand, "name"> = serverBrand()
): EmailMessage {
	const product = brand.name;
	const greeting = input.name ? `Hi ${input.name},` : "Hi,";
	const subject = `Verify your email address for ${product}`;
	const text = `${greeting}\n\nConfirm that this address belongs to you: ${input.url}\n\nIf you did not create ${indefiniteArticle(product)} ${product} account you can ignore this email.`;
	const html = `<p>${escapeHtml(greeting)}</p><p><a href="${escapeHtml(input.url)}">Verify your email address</a></p><p>If you did not create ${indefiniteArticle(product)} ${escapeHtml(product)} account you can ignore this email.</p>`;
	return { html, subject, text, to: input.to };
}

/**
 * Better Auth verification sender over `transport`. Without a transport,
 * development logs the link (so local sign-ups can be verified) and other
 * environments return null, which leaves email verification off.
 */
export function createVerificationSender(
	transport: EmailTransport | null,
	nodeEnv: "development" | "production" | "test"
):
	| ((email: {
			url: string;
			user: { email: string; name: string };
	  }) => Promise<void>)
	| null {
	if (transport) {
		return async ({ url, user }) => {
			const sent = await transport.send(
				verificationEmail({ name: user.name, to: user.email, url })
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
export function passwordResetEmail(
	input: {
		name: string;
		to: string;
		url: string;
	},
	brand: Pick<Brand, "name"> = serverBrand()
): EmailMessage {
	const product = brand.name;
	const greeting = input.name ? `Hi ${input.name},` : "Hi,";
	const subject = `Reset your ${product} password`;
	const text = `${greeting}\n\nSomeone asked to reset the password of this ${product} account. Choose a new password: ${input.url}\n\nThe link expires in 1 hour and signs out every device. If you did not ask for this you can ignore this email; your password stays the same.`;
	const html = `<p>${escapeHtml(greeting)}</p><p>Someone asked to reset the password of this ${escapeHtml(product)} account.</p><p><a href="${escapeHtml(input.url)}">Reset your password</a></p><p>The link expires in 1 hour and signs out every device. If you did not ask for this you can ignore this email; your password stays the same.</p>`;
	return { html, subject, text, to: input.to };
}

/**
 * v6 U6: Better Auth password reset sender over `transport` (the
 * verification mailer). Without a transport, environments other than
 * production log the link (so local accounts can be recovered); production
 * returns null, which `createAuth` refuses.
 */
export function createPasswordResetSender(
	transport: EmailTransport | null,
	nodeEnv: "development" | "production" | "test"
):
	| ((email: {
			url: string;
			user: { email: string; name: string };
	  }) => Promise<void>)
	| null {
	if (transport) {
		return async ({ url, user }) => {
			const sent = await transport.send(
				passwordResetEmail({ name: user.name, to: user.email, url })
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
