import {
	hasMethod,
	sessionProof,
	staffDeadline,
	staffMethods,
	staffPolicy,
	takeActionConfirmation,
} from "@alchemy/db/staff-store";
import {
	STAFF_ERROR_CODES,
	type StaffMethods,
} from "@alchemy/shared/staff-sign-in";

import type { AppConfig } from "../config";
import { ApiHttpError } from "../lib/errors";
import type { Principal, SessionUser } from "../types";
import { logAccountEvent } from "./account-security";
import { sessionRequired } from "./session";

/** The admin making a request (`c.var` behind `requireUser`). */
export interface StaffCaller {
	principal?: Principal;
	user: Pick<SessionUser, "email" | "id">;
}

/**
 * Admin sign-in (#119) in the API. Ask it only about callers who are admins
 * already (`isOperator`): it checks how they signed in, not who they are.
 *
 * API keys pass the first two: they are limited to the routes marked
 * `operatorKey` and are made behind the critical check themselves.
 */
export interface StaffSignIn {
	/** An always-ask action: confirmed for exactly this, once. */
	assertAction: (caller: StaffCaller, action: string) => Promise<void>;
	/** The admin area is open to this session. */
	assertAdmin: (caller: StaffCaller) => Promise<void>;
	/** ...and it confirmed in the last 30 minutes. `what` goes in the log. */
	assertCritical: (caller: StaffCaller, what: string) => Promise<void>;
}

function confirmRequired(action: string | null, methods: StaffMethods) {
	return new ApiHttpError(
		403,
		STAFF_ERROR_CODES.confirmRequired,
		"Confirm it's you first",
		{ action, methods }
	);
}

function methodRequired() {
	return new ApiHttpError(
		403,
		STAFF_ERROR_CODES.methodRequired,
		"Admins need an authenticator app or a passkey. Set one up on your account's security page"
	);
}

export function createStaffSignIn(
	config: Pick<AppConfig, "adminEmails">
): StaffSignIn {
	/** Null while the caller still has time to set up their first method. */
	const methodsOf = async (user: StaffCaller["user"]) => {
		const methods = await staffMethods(user.id);
		if (hasMethod(methods)) {
			return methods;
		}
		const policy = await staffPolicy(config.adminEmails);
		if (staffDeadline(policy, user.email)) {
			return null;
		}
		throw methodRequired();
	};
	const proofOf = async ({ principal, user }: StaffCaller) =>
		principal?.sessionId
			? await sessionProof({ sessionId: principal.sessionId, userId: user.id })
			: { proven: false, recent: false };

	return {
		assertAction: async ({ principal, user }, action) => {
			if (principal?.keyId) {
				throw sessionRequired();
			}
			const methods = await staffMethods(user.id);
			if (!hasMethod(methods)) {
				// Nothing to confirm with, so not even during the notice.
				throw methodRequired();
			}
			const confirmed =
				Boolean(principal?.sessionId) &&
				(await takeActionConfirmation(
					{ sessionId: principal?.sessionId ?? "", userId: user.id },
					action
				));
			if (!confirmed) {
				throw confirmRequired(action, methods);
			}
		},
		assertAdmin: async (caller) => {
			if (caller.principal?.keyId) {
				return;
			}
			const methods = await methodsOf(caller.user);
			if (methods && !(await proofOf(caller)).proven) {
				throw confirmRequired(null, methods);
			}
		},
		assertCritical: async (caller, what) => {
			if (caller.principal?.keyId) {
				return;
			}
			const methods = await methodsOf(caller.user);
			if (methods && !(await proofOf(caller)).recent) {
				throw confirmRequired(null, methods);
			}
			await logAccountEvent(caller.user.id, "account.critical_action", {
				action: what,
			});
		},
	};
}
