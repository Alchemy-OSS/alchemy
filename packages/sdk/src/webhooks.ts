import { WebhookVerificationError } from "./errors";
import type { NotificationPayload } from "./types";

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`. */
export const SIGNATURE_HEADER = "X-Alchemy-Signature";
/** The event name of a delivery, for example `server.crashed`. */
export const EVENT_HEADER = "X-Alchemy-Event";
/** The delivery id. It is the same on a retry: use it to drop duplicates. */
export const DELIVERY_HEADER = "X-Alchemy-Delivery";
/** Deliveries signed longer ago than this are refused (replay protection). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

const HEX_SIGNATURE = /^[a-f0-9]{64}$/;
const UNIX_SECONDS = /^\d{1,12}$/;
const encoder = new TextEncoder();

export interface VerifyWebhookInput {
	/** The request body exactly as received, before any JSON parsing. */
	body: string;
	/** The `X-Alchemy-Signature` header, or the request's `Headers`. */
	header: Headers | string | null | undefined;
	/** Current time in unix seconds (tests). */
	nowSeconds?: number;
	/** The channel's signing secret (`whsec_...`), shown once on create. */
	secret: string;
	toleranceSeconds?: number;
}

function parseHeader(
	header: string
): { signatures: string[]; timestamp: number } | null {
	let timestamp: number | null = null;
	const signatures: string[] = [];
	for (const part of header.split(",")) {
		const separator = part.indexOf("=");
		if (separator <= 0) {
			return null;
		}
		const key = part.slice(0, separator).trim();
		const value = part.slice(separator + 1).trim();
		if (key === "t") {
			if (!UNIX_SECONDS.test(value)) {
				return null;
			}
			timestamp = Number(value);
		} else if (key === "v1" && HEX_SIGNATURE.test(value)) {
			signatures.push(value);
		}
	}
	return timestamp !== null && signatures.length > 0
		? { signatures, timestamp }
		: null;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i += 1) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * Check the signature of a webhook delivery and return its payload.
 * Throws a {@link WebhookVerificationError} when the signature is missing,
 * older than the tolerance, or does not match. The comparison runs in
 * constant time (WebCrypto `verify`).
 *
 * ```ts
 * const event = await verifyWebhook({
 *   body: await request.text(),
 *   header: request.headers,
 *   secret: process.env.ALCHEMY_WEBHOOK_SECRET,
 * });
 * ```
 */
export async function verifyWebhook(
	input: VerifyWebhookInput
): Promise<NotificationPayload> {
	if (!input.secret) {
		throw new WebhookVerificationError("No signing secret was given");
	}
	const header =
		typeof input.header === "string"
			? input.header
			: input.header?.get(SIGNATURE_HEADER);
	const parsed = header ? parseHeader(header) : null;
	if (!parsed) {
		throw new WebhookVerificationError(
			`Missing or malformed ${SIGNATURE_HEADER} header`
		);
	}
	const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
	const tolerance = input.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
	if (Math.abs(now - parsed.timestamp) > tolerance) {
		throw new WebhookVerificationError("The signature timestamp is too old");
	}
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(input.secret),
		{ hash: "SHA-256", name: "HMAC" },
		false,
		["verify"]
	);
	const data = encoder.encode(`${parsed.timestamp}.${input.body}`);
	const results = await Promise.all(
		parsed.signatures.map((signature) =>
			crypto.subtle.verify("HMAC", key, fromHex(signature), data)
		)
	);
	if (!results.includes(true)) {
		throw new WebhookVerificationError("The signature does not match");
	}
	try {
		return JSON.parse(input.body) as NotificationPayload;
	} catch {
		throw new WebhookVerificationError("The body is not valid JSON");
	}
}
