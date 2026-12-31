import type { Database } from "@alchemy/db";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import { revokeResetTokens } from "./password-reset";

/** The person a security mail is for. */
export interface AccountEmailUser {
	email: string;
	name: string;
}

/**
 * Mails about changes to an account. All of them come together: an email
 * change is only offered when its notice and its link can both be sent.
 */
export interface AccountEmails {
	/** To the current address: someone asked for a change to `newEmail`. */
	emailChangeNotice: (email: {
		newEmail: string;
		requestedAt: Date;
		user: AccountEmailUser;
	}) => Promise<void>;
	/** To the new address (`to`): the link that makes the change. */
	emailChangeVerify: (email: {
		expiresInMinutes: number;
		name: string;
		to: string;
		url: string;
	}) => Promise<void>;
	/** After a passkey was added or deleted. */
	passkeyChanged: (email: {
		change: "added" | "deleted";
		changedAt: Date;
		user: AccountEmailUser;
	}) => Promise<void>;
	/** After a password change or reset. */
	passwordChanged: (email: {
		changedAt: Date;
		user: AccountEmailUser;
	}) => Promise<void>;
	/**
	 * After two-step sign-in was turned on or off, new one-time codes were
	 * made, or an admin's two-step sign-in was reset.
	 */
	twoStepChanged: (email: {
		change: "codes" | "disabled" | "enabled" | "reset";
		changedAt: Date;
		user: AccountEmailUser;
	}) => Promise<void>;
}

/** Verification row of a user's pending email change (at most one). */
export function emailChangeIdentifier(userId: string): string {
	return `email-change:${userId}`;
}

/**
 * Send off the request path: a slow or failing mail must not delay or fail
 * a change that is already made. The log names the mail, never the address
 * or the link.
 */
export function sendInBackground(
	what: string,
	send: () => Promise<void>
): void {
	send().catch((error: unknown) => {
		console.error(
			`[auth] ${what} mail failed:`,
			error instanceof Error ? error.message : String(error)
		);
	});
}

interface PasswordChangeDeps {
	database: Pick<Database, "collection">;
	emails: AccountEmails | undefined;
}

/**
 * After a password change or reset: drop a pending email change, because
 * the notice about one tells its owner to change the password, delete the
 * reset links mailed before it, which would replace the new password, and
 * send the password notice.
 */
export async function afterPasswordChange(
	{ database, emails }: PasswordChangeDeps,
	user: AccountEmailUser & { id: string }
): Promise<void> {
	await database
		.collection("verification")
		.deleteMany({ identifier: emailChangeIdentifier(user.id) });
	await revokeResetTokens(database, user.id);
	if (emails) {
		sendInBackground("password changed", () =>
			emails.passwordChanged({
				changedAt: new Date(),
				user: { email: user.email, name: user.name },
			})
		);
	}
}

const CHANGE_PASSWORD_PATH = "/change-password";

/**
 * Runs {@link afterPasswordChange} after `/change-password`. A reset calls
 * it from `emailAndPassword.onPasswordReset`.
 */
export function accountEmailsPlugin(deps: PasswordChangeDeps) {
	return {
		hooks: {
			after: [
				{
					handler: createAuthMiddleware(async (ctx) => {
						const user = ctx.context.session?.user;
						if (user && !(ctx.context.returned instanceof Error)) {
							await afterPasswordChange(deps, user);
						}
					}),
					matcher: (ctx: { path?: string }) =>
						ctx.path === CHANGE_PASSWORD_PATH,
				},
			],
		},
		id: "alchemy-account-emails",
	} satisfies BetterAuthPlugin;
}
