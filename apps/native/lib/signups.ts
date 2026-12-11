import type { CatalogFeatures } from "@alchemy/shared/api";
import {
	type JoinWaitlistInput,
	JoinWaitlistInputSchema,
} from "@alchemy/shared/availability";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { type LocationId, LocationIdSchema } from "@alchemy/shared/plans";
import {
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
	SIGNUPS_PAUSED_STATUS,
} from "@alchemy/shared/signups-paused";

/**
 * Sign-ups paused (`SIGNUPS_PAUSED=1` on the API) and the signed-out intro,
 * as the web app shows them on `/` and `/signup`. Pure functions, so the
 * screen and the tests read the same rules.
 */

/** Heading of the card that replaces the sign-up form while paused. */
export const SIGNUPS_WAITLIST_TITLE = "Join the waitlist";

/** Line above the waitlist email field. */
export const SIGNUPS_WAITLIST_PROMPT = "Get an email when sign-ups open";

/** What the card says once the email is listed (the web's text). */
export const SIGNUPS_WAITLIST_DONE =
	"You're on the list. We'll email you when sign-ups open.";

/** Small print under the waitlist field (the web's text). */
export const WAITLIST_PRIVACY_NOTE =
	"We only use this address to tell you about availability.";

/**
 * What the sign-up form shows when the account was not created and the
 * answer says nothing a person can act on (the web's text).
 */
export const SIGN_UP_FAILED_TEXT =
	"We could not create your account. Try again in a minute.";

/** Most games the intro names one by one (the web's sentence limit). */
const INTRO_MAX_NAMES = 4;

/**
 * "CS2, Bedrock, Minecraft, TF2 and 8 more": the offered games by short
 * name, as the web's home page description lists them.
 */
export function introGameNames(
	games: readonly { shortName: string }[] = OFFERED_GAME_LIST,
	maxNames: number = INTRO_MAX_NAMES
): string {
	const names = games.map((game) => game.shortName);
	if (names.length > maxNames) {
		return `${names.slice(0, maxNames).join(", ")} and ${names.length - maxNames} more`;
	}
	if (names.length <= 1) {
		return names.join("");
	}
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The signed-out intro: the web home page's description, then what the app
 * is for.
 */
export function introText(
	games: readonly { shortName: string }[] = OFFERED_GAME_LIST
): string {
	return `Open-source game server hosting for ${introGameNames(games)}. Each server gets its own machine and sleeps when nobody plays. Sign in to manage your servers, watch the console and control power on the go.`;
}

/**
 * What the sign-up card shows: the form, the waitlist while sign-ups are
 * paused (`features.signupsPaused`), or the form held (disabled) while the
 * catalog that says which is loading. A catalog that fails to load shows
 * the form: the API's 403 is the backstop, and the form reports it.
 */
export type SignUpView = "checking" | "form" | "paused";

export function signUpView(catalog: {
	failed: boolean;
	features: Pick<Partial<CatalogFeatures>, "signupsPaused"> | undefined;
	loaded: boolean;
}): SignUpView {
	if (catalog.loaded) {
		return catalog.features?.signupsPaused === true ? "paused" : "form";
	}
	return catalog.failed ? "form" : "checking";
}

/**
 * A failed sign-up as Better Auth's client reports it: the JSON body spread
 * into the object (`code` and `message` from Better Auth, or the API's
 * `{ error: { code, message } }`), plus `status` and `statusText`.
 */
export interface SignUpFailure {
	code?: unknown;
	error?: unknown;
	message?: unknown;
	status?: unknown;
	statusText?: unknown;
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function failureCode(failure: SignUpFailure): string | null {
	const { error } = failure;
	if (typeof error === "object" && error !== null) {
		const nested = text((error as { code?: unknown }).code);
		if (nested) {
			return nested;
		}
	}
	return text(failure.code);
}

function failureMessage(failure: SignUpFailure): string | null {
	const { error } = failure;
	if (typeof error === "object" && error !== null) {
		const nested = text((error as { message?: unknown }).message);
		if (nested) {
			return nested;
		}
	}
	return text(failure.message);
}

/** The API refused the sign-up because sign-ups are paused. */
export function isSignupsPausedFailure(
	failure: SignUpFailure | null | undefined
): boolean {
	return failure ? failureCode(failure) === SIGNUPS_PAUSED_CODE : false;
}

/**
 * A 403 that may be the pause: the API's own `signups_paused`, or a refusal
 * without a readable code (an edge block page in front of the API). The
 * screen re-reads the catalog to tell which.
 */
export function mayBeSignupsPaused(
	failure: SignUpFailure | null | undefined
): boolean {
	if (!failure) {
		return false;
	}
	if (isSignupsPausedFailure(failure)) {
		return true;
	}
	return (
		failure.status === SIGNUPS_PAUSED_STATUS && failureCode(failure) === null
	);
}

/**
 * The sentence the sign-up form shows for a failed sign-up. A readable
 * refusal (address taken, weak password, `signups_paused`) keeps its
 * message; anything else shows {@link SIGN_UP_FAILED_TEXT}, never a status
 * text such as "Forbidden".
 */
export function signUpFailureText(
	failure: SignUpFailure | null | undefined
): string {
	if (!failure) {
		return SIGN_UP_FAILED_TEXT;
	}
	if (isSignupsPausedFailure(failure)) {
		return SIGNUPS_PAUSED_MESSAGE;
	}
	const status = typeof failure.status === "number" ? failure.status : 0;
	if (status === 0 || status >= 500 || failureCode(failure) === null) {
		return SIGN_UP_FAILED_TEXT;
	}
	return failureMessage(failure) ?? SIGN_UP_FAILED_TEXT;
}

/** The region a paused-sign-up waitlist entry names: the first open one. */
export function waitlistLocation(
	openLocations: readonly string[] | undefined
): LocationId | null {
	for (const id of openLocations ?? []) {
		const parsed = LocationIdSchema.safeParse(id);
		if (parsed.success) {
			return parsed.data;
		}
	}
	return null;
}

/**
 * The `POST /api/waitlist` body for a paused sign-up, or null when the
 * email is not an address.
 */
export function signupsWaitlistBody(
	email: string,
	location: LocationId
): JoinWaitlistInput | null {
	const parsed = JoinWaitlistInputSchema.safeParse({
		email,
		location,
		reason: "signups_paused",
	});
	return parsed.success ? parsed.data : null;
}
