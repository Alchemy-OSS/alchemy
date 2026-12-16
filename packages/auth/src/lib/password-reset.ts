import type { Database } from "@alchemy/db";

/** v6 U6: password reset mail to deliver (the link lands on the web reset page). */
export interface PasswordResetEmail {
	url: string;
	user: { email: string; name: string };
}

/** Better Auth's verification rows of password reset links. */
const RESET_TOKEN_IDENTIFIER = /^reset-password:/;

/**
 * v6: delete every live password reset link of `userId` (Better Auth
 * consumes only the token used; siblings would stay valid for their hour).
 */
export async function revokeResetTokens(
	database: Pick<Database, "collection">,
	userId: string
): Promise<void> {
	await database
		.collection("verification")
		.deleteMany({ identifier: RESET_TOKEN_IDENTIFIER, value: userId });
}

/**
 * v6 U6: send the reset mail, then run `onSent` (the audit event), off the
 * request path. Errors are logged, never surfaced to the caller.
 */
export function deliverResetInBackground(
	send: (email: PasswordResetEmail) => Promise<void>,
	{ url, user }: PasswordResetEmail,
	onSent: () => Promise<void>
): void {
	const run = async () => {
		await send({ url, user: { email: user.email, name: user.name } });
		await onSent();
	};
	run().catch((error: unknown) => {
		console.error(
			"[auth] password reset mail failed:",
			error instanceof Error ? error.message : String(error)
		);
	});
}
