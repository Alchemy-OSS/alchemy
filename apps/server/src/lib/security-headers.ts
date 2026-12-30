import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";

/**
 * #90: browser security headers on every API answer. The API serves JSON
 * (and a few small pages) that no site should frame, sniff or follow with a
 * full referrer; HTTPS is pinned for a year on this host only.
 *
 * The cross-origin isolation headers stay off: the panel and the docs call
 * the API from other titan.tf hosts and sign-in returns through it, which
 * `Cross-Origin-Resource-Policy: same-origin` or `Cross-Origin-Opener-Policy`
 * would break.
 *
 * An attachment goes without the framing headers: the panel starts downloads
 * in a hidden frame, which some browsers refuse otherwise, and a file that is
 * saved is never shown in a frame.
 */
export function securityHeaders(): MiddlewareHandler {
	const setHeaders = secureHeaders({
		contentSecurityPolicy: { frameAncestors: ["'none'"] },
		crossOriginEmbedderPolicy: false,
		crossOriginOpenerPolicy: false,
		crossOriginResourcePolicy: false,
		referrerPolicy: "no-referrer",
		strictTransportSecurity: "max-age=31536000",
		xContentTypeOptions: true,
		xFrameOptions: "DENY",
	});
	return async (c, next) => {
		await setHeaders(c, next);
		const { headers } = c.res;
		if (headers.get("Content-Disposition")?.startsWith("attachment")) {
			headers.delete("Content-Security-Policy");
			headers.delete("X-Frame-Options");
		}
	};
}
