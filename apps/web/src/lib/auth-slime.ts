/**
 * Pure helpers of the slime on the sign-in and create-account pages
 * (components/auth/auth-slime.tsx): what it does with its eyes, and how far
 * a new account is from complete.
 */

/** What the slime is doing. */
export type SlimeMood =
	/** Eyes closed, breathing slowly: nobody has touched the page for a while. */
	| "asleep"
	/** Awake, eyes follow the pointer. */
	| "idle"
	/** A text field has focus: eyes follow what is typed. */
	| "watch"
	/** A hidden password field has focus: eyes squeezed shut. */
	| "shy"
	/** A password shown in plain text has focus: eyes wide open. */
	| "peek"
	/** Something went well: smiling eyes. */
	| "happy";

/** The part of a focused field the slime reacts to. */
export interface SlimeField {
	autoComplete: string;
	type: string;
	valueLength: number;
}

/** How far the eyes travel, in units of the mark's view box. */
export const LOOK_X = 2.4;
export const LOOK_Y = 1.8;

/** Characters after which the eyes have reached the right edge of a field. */
const FIELD_CHARACTERS = 26;

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** Whether a field holds a password (in either its hidden or shown state). */
export function isPasswordField(
	field: Pick<SlimeField, "autoComplete">
): boolean {
	return field.autoComplete.includes("password");
}

/**
 * Mood for the field that has focus. A password is never watched: hidden, the
 * slime shuts its eyes; shown (the eye toggle), it peeks.
 */
export function moodForField(field: SlimeField | null): SlimeMood {
	if (!field) {
		return "idle";
	}
	if (isPasswordField(field)) {
		return field.type === "password" ? "shy" : "peek";
	}
	return "watch";
}

/** Horizontal look while typing: left edge for an empty field, right when full. */
export function caretLook(valueLength: number): number {
	const progress = clamp(valueLength / FIELD_CHARACTERS, 0, 1);
	return (progress * 2 - 1) * LOOK_X;
}

/**
 * Look toward a pointer at (dx, dy) pixels from the slime. Far pointers reach
 * the limit; near ones move the eyes a little.
 */
export function pointerLook(dx: number, dy: number): [number, number] {
	const reach = 260;
	return [clamp(dx / reach, -1, 1) * LOOK_X, clamp(dy / reach, -1, 1) * LOOK_Y];
}

/** Values of the create-account form that count toward a finished account. */
export interface SignUpValues {
	acceptTerms: boolean;
	email: string;
	name: string;
	password: string;
}

/** Steps of creating an account: one bubble each. */
export const SIGN_UP_STEPS = 4;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * How many of the create-account steps are filled in well enough to pass the
 * form's own checks (name, email, password, consent). Only for the bubbles:
 * the form validates on submit as before.
 */
export function signUpProgress(values: SignUpValues): number {
	return [
		values.name.trim().length >= 2,
		EMAIL_SHAPE.test(values.email.trim()),
		values.password.length >= 8,
		values.acceptTerms,
	].filter(Boolean).length;
}
