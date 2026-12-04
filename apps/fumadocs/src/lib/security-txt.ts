import { SITE_URL } from "./site";

/** RFC 9116 location of the disclosure policy. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";

/**
 * The docs host shares the main site's disclosure policy: the web app
 * publishes `/.well-known/security.txt` with the deployment's security
 * contact (apps/web, `SECURITY_CONTACT_EMAIL`). Without a main site URL there
 * is no policy to point at, so the docs answer 404 rather than an invalid
 * file.
 */
export function securityTxtResponse(
  siteUrl: string | null = SITE_URL,
): Response {
  if (!siteUrl) {
    return new Response("No security contact is configured.\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      status: 404,
    });
  }
  return Response.redirect(`${siteUrl}${SECURITY_TXT_PATH}`, 308);
}
