import {
	claimStaffNotice,
	noticeEndsAt,
	staffPolicy,
} from "@alchemy/db/staff-store";
import {
	ACCOUNT_SECURITY_PATH,
	TWO_FACTOR_ISSUER,
} from "@alchemy/shared/account-security";
import { STAFF_CONFIRM_MINUTES } from "@alchemy/shared/staff-sign-in";

import type { AppDeps } from "../types";

const DAY = new Intl.DateTimeFormat("en-GB", {
	dateStyle: "long",
	timeStyle: "short",
	timeZone: "UTC",
});

/**
 * Start the admin sign-in rule (#119) and mail its notice, once: the admins
 * of that moment have three days to set up an authenticator or a passkey.
 */
export async function announceStaffSignIn({
	capacity,
	config,
}: Pick<AppDeps, "config"> & {
	capacity: Pick<AppDeps["capacity"], "emailOperators">;
}): Promise<boolean> {
	if (config.adminEmails.size === 0) {
		return false;
	}
	const policy = await staffPolicy(config.adminEmails);
	if (policy.noticeSentAt || !(await claimStaffNotice())) {
		return false;
	}
	const securityUrl = new URL(ACCOUNT_SECURITY_PATH, config.publicWebUrl);
	await capacity.emailOperators(
		"Admins now sign in with an authenticator or a passkey",
		[
			`Every ${TWO_FACTOR_ISSUER} admin needs an authenticator app or a passkey. Set one up by ${DAY.format(noticeEndsAt(policy))} UTC: ${securityUrl}`,
			"After that the admin area stays closed for your account until you do. Keep the one-time codes you get somewhere safe: they let you in when you lose your device.",
			`Actions that change something ask you to confirm it's you, then not again for ${STAFF_CONFIRM_MINUTES} minutes.`,
		].join("\n\n")
	);
	return true;
}
