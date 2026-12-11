/**
 * The pause switch for sign-ups (`SIGNUPS_PAUSED=1` on the API). While it
 * is on, `POST /api/auth/sign-up/email` answers HTTP 403 with this code and
 * message (JSON, with the API's normal CORS headers), and the public catalog
 * says `features.signupsPaused: true`, so the web shows the waitlist in
 * place of the sign-up form. Existing accounts sign in as usual.
 */

/** `error.code` of a refused sign-up. */
export const SIGNUPS_PAUSED_CODE = "signups_paused";

/** `error.message` of a refused sign-up, and the line the sign-up page shows. */
export const SIGNUPS_PAUSED_MESSAGE =
	"Sign-ups are closed during the preview.";

/** HTTP status of a refused sign-up. */
export const SIGNUPS_PAUSED_STATUS = 403;

/** The Better Auth path that creates an account (under `/api/auth`). */
export const SIGN_UP_PATH = "/sign-up/email";
