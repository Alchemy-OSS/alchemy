import { providerIdempotencyKey } from "./idempotency";
import { recipientDomain, redactText } from "./redact";
import {
	backoffMs,
	defaultSleep,
	isRetryableStatus,
	MAX_ATTEMPTS,
	retryAfterMs,
} from "./retry";

/** The self-hosted useSend of A Major; USESEND_URL overrides it. */
export const USESEND_DEFAULT_URL = "https://send.amajor.ai";
/** Resend's send endpoint, for self-hosters who use Resend instead. */
export const RESEND_SEND_URL = "https://api.resend.com/emails";
/** Deadline of one request to the provider. */
export const SEND_TIMEOUT_MS = 10_000;
const TRAILING_SLASHES = /\/+$/;

export type EmailProviderKind = "resend" | "usesend";

export interface OutgoingEmail {
	html: string;
	/**
	 * Stable description of this one email, the same on every retry, such as
	 * `verify:<userId>:<sha256 of the token>` (see `emailKey`). Never a raw
	 * token or link. Hashed before it is sent. Without one, each `send` call
	 * gets its own random key (its retries still share it).
	 */
	idempotencyKey?: string;
	subject: string;
	/** Template name, for logs. */
	template?: string;
	text: string;
	to: string;
}

export type SendFailure =
	| "not_configured"
	| "rejected"
	| "timeout"
	| "unavailable";

export type SendResult =
	| { id: string | null; ok: true }
	| { ok: false; reason: SendFailure; status?: number };

/** What the provider writes to the log. Fields never hold secrets. */
export interface EmailLogger {
	info: (message: string, fields: Record<string, unknown>) => void;
	warn: (message: string, fields: Record<string, unknown>) => void;
}

export interface EmailProviderOptions {
	/** USESEND_API_KEY (or the Resend key). Null: nothing is sent. */
	apiKey: string | null | undefined;
	fetch?: typeof fetch;
	/** EMAIL_FROM, e.g. "Alchemy <no-reply@titan.tf>". Null: nothing is sent. */
	from: string | null | undefined;
	logger?: EmailLogger;
	provider?: EmailProviderKind;
	random?: () => number;
	/** EMAIL_REPLY_TO; sent as the reply-to address when set. */
	replyTo?: string | null;
	sleep?: (ms: number) => Promise<void>;
	timeoutMs?: number;
	/** USESEND_URL, the useSend origin. Ignored for Resend. */
	url?: string | null;
}

export interface EmailProvider {
	/** True when a key and a sender are set. */
	readonly configured: boolean;
	/** Sends one email. Never throws; the result says what happened. */
	send: (email: OutgoingEmail) => Promise<SendResult>;
}

const consoleLogger: EmailLogger = {
	info: (message, fields) => console.info(`[email] ${message}`, fields),
	warn: (message, fields) => console.warn(`[email] ${message}`, fields),
};

function endpointOf(options: EmailProviderOptions): string {
	if (options.provider === "resend") {
		return RESEND_SEND_URL;
	}
	const origin = (options.url || USESEND_DEFAULT_URL).replace(
		TRAILING_SLASHES,
		""
	);
	return `${origin}/api/v1/emails`;
}

/** useSend takes `replyTo`, Resend `reply_to`; both take an array of recipients. */
function requestBody(
	kind: EmailProviderKind,
	from: string,
	replyTo: string | null | undefined,
	email: OutgoingEmail
): string {
	const body: Record<string, unknown> = {
		from,
		html: email.html,
		subject: email.subject,
		text: email.text,
		to: [email.to],
	};
	if (replyTo) {
		body[kind === "resend" ? "reply_to" : "replyTo"] = replyTo;
	}
	return JSON.stringify(body);
}

async function providerMessageId(response: Response): Promise<string | null> {
	try {
		const data = (await response.json()) as { emailId?: unknown; id?: unknown };
		const id = data.emailId ?? data.id;
		return typeof id === "string" ? id : null;
	} catch {
		return null;
	}
}

async function errorText(response: Response): Promise<string> {
	try {
		return redactText(await response.text());
	} catch {
		return "";
	}
}

interface LogFields extends Record<string, unknown> {
	provider: EmailProviderKind;
	recipientDomain: string;
	template: string;
}

type Attempt =
	| { done: SendResult }
	| { retry: SendResult; retryAfter: number | null };

function isTimeout(error: unknown): boolean {
	return (
		error instanceof Error &&
		(error.name === "TimeoutError" || error.name === "AbortError")
	);
}

/**
 * The mail provider: one POST per try to useSend (`<USESEND_URL>/api/v1/emails`)
 * or Resend, with a Bearer key, a 10 s deadline per request, an
 * Idempotency-Key and both HTML and plain text.
 *
 * Tries: up to 3. Network errors, 5xx and 429 are tried again after a
 * backoff with jitter (Retry-After wins on a 429). Any other status, 403 for
 * a sender outside the key's domain included, is final. A timed-out request
 * is not repeated: it may still be delivered, and waiting another 10 s
 * would hold the caller too long.
 *
 * Without a key or a sender it logs one redacted line and reports
 * `not_configured`. Logs carry the template name and the recipient's domain,
 * never the address, the body, a link, a code or the key.
 */
export function createEmailProvider(
	options: EmailProviderOptions
): EmailProvider {
	const kind = options.provider ?? "usesend";
	const logger = options.logger ?? consoleLogger;
	const fetchImpl = options.fetch ?? fetch;
	const sleep = options.sleep ?? defaultSleep;
	const timeoutMs = options.timeoutMs ?? SEND_TIMEOUT_MS;
	const { apiKey, from } = options;
	const endpoint = endpointOf(options);

	/** One POST. A `retry` outcome may be tried again after `retryAfter`. */
	async function tryOnce(
		request: RequestInit,
		fields: LogFields,
		attempt: number
	): Promise<Attempt> {
		try {
			const response = await fetchImpl(endpoint, {
				...request,
				signal: AbortSignal.timeout(timeoutMs),
			});
			if (response.ok) {
				return { done: { id: await providerMessageId(response), ok: true } };
			}
			logger.warn("email provider refused the send", {
				...fields,
				attempt,
				error: await errorText(response),
				status: response.status,
			});
			const failure = { status: response.status };
			if (!isRetryableStatus(response.status)) {
				return { done: { ...failure, ok: false, reason: "rejected" } };
			}
			return {
				retry: { ...failure, ok: false, reason: "unavailable" },
				retryAfter: retryAfterMs(response.headers.get("retry-after")),
			};
		} catch (error) {
			const timedOut = isTimeout(error);
			logger.warn(timedOut ? "email send timed out" : "email send failed", {
				...fields,
				attempt,
				error: redactText(
					error instanceof Error ? error.message : String(error)
				),
			});
			if (timedOut) {
				return { done: { ok: false, reason: "timeout" } };
			}
			return { retry: { ok: false, reason: "unavailable" }, retryAfter: null };
		}
	}

	/** Tries `attempt` and, while the outcome allows, the ones after it. */
	async function tryFrom(
		attempt: number,
		request: RequestInit,
		fields: LogFields
	): Promise<SendResult> {
		const outcome = await tryOnce(request, fields, attempt);
		if ("done" in outcome) {
			return outcome.done;
		}
		if (attempt >= MAX_ATTEMPTS) {
			return outcome.retry;
		}
		await sleep(backoffMs(attempt, outcome.retryAfter, options.random));
		return tryFrom(attempt + 1, request, fields);
	}

	function send(email: OutgoingEmail): Promise<SendResult> {
		const fields: LogFields = {
			provider: kind,
			recipientDomain: recipientDomain(email.to),
			template: email.template ?? "unnamed",
		};
		if (!(apiKey && from)) {
			logger.info("email not sent: no provider configured", fields);
			return Promise.resolve({ ok: false, reason: "not_configured" });
		}
		const request: RequestInit = {
			body: requestBody(kind, from, options.replyTo, email),
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
				"Idempotency-Key": providerIdempotencyKey(
					email.idempotencyKey ?? crypto.randomUUID()
				),
			},
			method: "POST",
		};
		return tryFrom(1, request, fields);
	}

	return { configured: Boolean(apiKey && from), send };
}

/** USESEND_API_KEY, USESEND_URL, EMAIL_FROM and EMAIL_REPLY_TO from `env`. */
export function emailProviderFromEnv(
	env: Readonly<Record<string, string | undefined>> = process.env,
	overrides: Partial<EmailProviderOptions> = {}
): EmailProvider {
	const value = (name: string) => env[name]?.trim() || null;
	return createEmailProvider({
		apiKey: value("USESEND_API_KEY"),
		from: value("EMAIL_FROM"),
		replyTo: value("EMAIL_REPLY_TO"),
		url: value("USESEND_URL"),
		...overrides,
	});
}
