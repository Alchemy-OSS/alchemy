import { z } from "zod";

import { BackupCodeSchema, TotpCodeSchema } from "./account-security";

/**
 * How Alchemy admins sign in (the accounts of `ADMIN_EMAILS`, issue #119).
 *
 * - Every admin needs an authenticator app or a passkey. Admins from before
 *   the rule have {@link STAFF_NOTICE_DAYS} days; after that the admin pages
 *   and `/api/admin/*` stay closed until one is set up. A later admin sets it
 *   up first.
 * - Critical actions ask again ("confirm it's you"), then not for
 *   {@link STAFF_CONFIRM_MINUTES} minutes in that session.
 * - Resetting another admin and changing one's own ways in ask every time.
 *
 * The API answers 403 with one of {@link STAFF_ERROR_CODES}; the web app
 * opens one dialog, posts to {@link STEP_UP_PATHS} and repeats the request.
 */

/**
 * Whether the account is an admin: its address is in `ADMIN_EMAILS` (lower
 * case) and proven, so signing up with such an address is not enough.
 */
export function isStaffUser(
	adminEmails: ReadonlySet<string>,
	user: { email: string; emailVerified: boolean }
): boolean {
	return user.emailVerified && adminEmails.has(user.email.toLowerCase());
}

/** Days admins from before the rule have to set up a method. */
export const STAFF_NOTICE_DAYS = 3;
/** After a confirmation, critical actions do not ask for this long. */
export const STAFF_CONFIRM_MINUTES = 30;
/** How long a confirmation of one always-ask action waits for that action. */
export const STAFF_ACTION_CONFIRM_MINUTES = 5;
/** Wrong codes in one window before the codes stop being checked. */
export const STEP_UP_ATTEMPTS = { max: 5, windowMinutes: 15 } as const;
export const STAFF_RECOVERY_CODE_COUNT = 10;

export const STAFF_ERROR_CODES = {
	/** Confirm it's you, then repeat the request. */
	confirmRequired: "confirm_required",
	/** Set up an authenticator app or a passkey first. */
	methodRequired: "staff_method_required",
} as const;

/** Better Auth paths (relative to `/api/auth`) of the confirmation. */
export const STEP_UP_PATHS = {
	passkeyOptions: "/step-up/passkey-options",
	passkeyVerify: "/step-up/passkey",
	recovery: "/step-up/recovery",
	recoveryCodes: "/step-up/recovery-codes",
	status: "/step-up/status",
	totp: "/step-up/totp",
} as const;

export const STEP_UP_ERROR_CODES = {
	codeUsed: "STEP_UP_CODE_USED",
	failed: "STEP_UP_FAILED",
	locked: "STEP_UP_LOCKED",
	notStaff: "STEP_UP_NOT_STAFF",
} as const;

/**
 * The actions that ask every time. A confirmation given for one of them
 * works once, for that action only.
 */
export const STAFF_ACTIONS = {
	addPasskey: "passkey.add",
	changeEmail: "email.change",
	deletePasskey: "passkey.delete",
	disableTwoFactor: "two_factor.disable",
	enableTwoFactor: "two_factor.enable",
	newBackupCodes: "two_factor.backup_codes",
	newRecoveryCodes: "recovery_codes.new",
} as const;
const ACTION_MAX = 120;
/** The always-ask action of resetting one admin's two-step sign-in. */
export function resetStaffAction(userId: string): string {
	return `staff.reset:${userId}`;
}

/** The always-ask action being confirmed; absent for the 30 minute kind. */
const StepUpActionSchema = z.string().min(1).max(ACTION_MAX).optional();

export const StepUpTotpInputSchema = z.object({
	action: StepUpActionSchema,
	code: TotpCodeSchema,
});
export const StepUpRecoveryInputSchema = z.object({
	action: StepUpActionSchema,
	code: BackupCodeSchema,
});
export const StepUpPasskeyInputSchema = z.object({
	action: StepUpActionSchema,
	/** The browser's `AuthenticationResponseJSON`; the server checks it. */
	response: z.looseObject({ id: z.string().min(1).max(2048) }),
});

/** Which ways of confirming the account has. */
export const StaffMethodsSchema = z.object({
	authenticator: z.boolean(),
	passkey: z.boolean(),
});
export type StaffMethods = z.infer<typeof StaffMethodsSchema>;

/** `details` of a `confirm_required` answer. */
export const ConfirmRequiredDetailsSchema = z.object({
	/** Set for an always-ask action: confirm with this value. */
	action: z.string().nullable().default(null),
	methods: StaffMethodsSchema,
});
export type ConfirmRequiredDetails = z.infer<
	typeof ConfirmRequiredDetailsSchema
>;

/**
 * A time as ISO text. Better Auth's client turns such text into a `Date` by
 * itself, so a page can get either.
 */
const TimeTextSchema = z.preprocess(
	(value) => (value instanceof Date ? value.toISOString() : value),
	z.string()
);

/** `GET /api/auth/step-up/status`: where the caller stands. */
export const StaffStatusDtoSchema = z.object({
	/** When a missing method closes the admin area; null when it already has. */
	deadline: TimeTextSchema.nullable(),
	methods: StaffMethodsSchema,
	/** This session proved a method, so the admin area is open to it. */
	proven: z.boolean(),
	/** Recovery codes left, whichever kind the account has. */
	recoveryCodesLeft: z.number().int(),
	staff: z.boolean(),
});
export type StaffStatusDto = z.infer<typeof StaffStatusDtoSchema>;

/** Whether the admin API answers this admin now, or refuses until a step is done. */
export function staffAreaOpen({
	deadline,
	methods,
	proven,
	staff,
}: StaffStatusDto): boolean {
	if (!staff) {
		return false;
	}
	return methods.authenticator || methods.passkey ? proven : deadline !== null;
}

export const RecoveryCodesDtoSchema = z.object({
	codes: z.array(z.string()),
});

// ---------------------------------------------------------------------------
// The admin list (`/api/admin/staff`)
// ---------------------------------------------------------------------------

export const StaffMemberDtoSchema = z.object({
	email: z.string(),
	/** Null while nobody signed up with the address. */
	id: z.string().nullable(),
	methods: StaffMethodsSchema,
	name: z.string().nullable(),
	/** The caller. */
	you: z.boolean(),
});
export type StaffMemberDto = z.infer<typeof StaffMemberDtoSchema>;

export const StaffListDtoSchema = z.object({
	members: z.array(StaffMemberDtoSchema),
});
export type StaffListDto = z.infer<typeof StaffListDtoSchema>;

export const RESET_REASON_MIN = 3;
export const RESET_REASON_MAX = 500;
export const ResetStaffInputSchema = z.object({
	reason: z.string().trim().min(RESET_REASON_MIN).max(RESET_REASON_MAX),
});
export type ResetStaffInput = z.infer<typeof ResetStaffInputSchema>;

export const ResetStaffResponseSchema = z.object({ ok: z.literal(true) });
