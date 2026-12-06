/**
 * Log hygiene for mail. A log line may name the template and the recipient's
 * domain; it never holds the full address, a link, a token, a one-time code
 * or the API key.
 */

const EMAIL_ADDRESS = /[^\s<>"'@]+@([^\s<>"'@]+\.[^\s<>"'@]+)/g;
const URL_LIKE = /\b(?:https?|ftp):\/\/[^\s"'<>]+/gi;
const LONG_DIGITS = /\b\d{4,}\b/g;
const TOKEN_LIKE = /\b[A-Za-z0-9_-]{24,}\b/g;
const MAX_LOGGED_TEXT = 200;
const CLOSING_ANGLE = />$/;

/** "example.com" for "player@example.com"; "unknown" when there is no domain. */
export function recipientDomain(address: string): string {
	const at = address.lastIndexOf("@");
	if (at < 0) {
		return "unknown";
	}
	const domain = address
		.slice(at + 1)
		.trim()
		.replace(CLOSING_ANGLE, "")
		.toLowerCase();
	return domain || "unknown";
}

/**
 * Provider error text, safe to log: addresses keep only their domain, links,
 * long numbers (codes) and token-like strings are masked, and the result is
 * cut to 200 characters.
 */
export function redactText(text: string): string {
	return text
		.replace(EMAIL_ADDRESS, (_match, domain: string) => `[address]@${domain}`)
		.replace(URL_LIKE, "[link]")
		.replace(LONG_DIGITS, "[number]")
		.replace(TOKEN_LIKE, "[token]")
		.slice(0, MAX_LOGGED_TEXT);
}
