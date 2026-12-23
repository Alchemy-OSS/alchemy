/**
 * The way back in for an admin who lost their device and has no recovery
 * code, when no other admin can reset them (#119).
 *
 *   bun apps/server/src/cli/reset-admin-sign-in.ts <email> --reason "<why>"
 *   docker exec <api-container> bun src/cli/reset-admin-sign-in.ts <email> --reason "<why>"
 *
 * Runs on the server with the API's environment (DATABASE_URL,
 * ADMIN_EMAILS). It removes the authenticator, passkeys and recovery codes
 * of that admin, turns off their API keys and signs them out everywhere.
 * They then sign in with their password, set up a new method and turn the
 * keys back on that they still need; the reset is in their audit log and
 * mailed to them. Only addresses in ADMIN_EMAILS can be reset.
 */
import { createDb } from "@alchemy/db";
import { ResetStaffInputSchema } from "@alchemy/shared/staff-sign-in";
import mongoose from "mongoose";

import type { AppConfig } from "../config";
import type { EmailTransport } from "../lib/email";
import { resetStaffMember, staffByEmail } from "../services/staff-admin";

const USAGE = 'Usage: reset-admin-sign-in.ts <email> --reason "<why>"';

export interface ResetArgs {
	email: string;
	reason: string;
}

/** The address and the reason, or null when either is missing. */
export function parseResetArgs(argv: readonly string[]): ResetArgs | null {
	const flag = argv.indexOf("--reason");
	const input = ResetStaffInputSchema.safeParse({
		reason: flag === -1 ? "" : argv[flag + 1],
	});
	const email = argv.find(
		(value, index) => value.includes("@") && (flag === -1 || index !== flag + 1)
	);
	return email && input.success ? { email, reason: input.data.reason } : null;
}

/** Reset the admin; returns the line to print. Needs a database connection. */
export async function resetAdminSignIn(
	deps: { config: AppConfig; email: EmailTransport | null },
	{ email, reason }: ResetArgs
): Promise<string> {
	const target = await staffByEmail(deps.config.adminEmails, email);
	if (!target) {
		throw new Error("No verified account with that address is in ADMIN_EMAILS");
	}
	await resetStaffMember(
		{ ...deps, bus: null },
		{ byUserId: null, reason, target }
	);
	return "Reset. Sign in with the password, then set up an authenticator or a passkey. The API keys are off: turn on the ones you still need.";
}

export async function main(argv: readonly string[]): Promise<void> {
	const args = parseResetArgs(argv);
	if (!args) {
		throw new Error(USAGE);
	}
	const { ENV } = await import("../env.server");
	const { loadConfig } = await import("../config");
	const { createEmailTransport } = await import("../lib/email");
	const config = loadConfig(ENV);
	await createDb({ DATABASE_URL: config.databaseUrl });
	try {
		const line = await resetAdminSignIn(
			{ config, email: createEmailTransport(config) },
			args
		);
		process.stdout.write(`${line}\n`);
	} finally {
		await mongoose.disconnect();
	}
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		process.stderr.write(
			`${error instanceof Error ? error.message : String(error)}\n`
		);
		process.exitCode = 1;
	});
}
