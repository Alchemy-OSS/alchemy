import type { Metadata } from "next";

import { SessionsCard } from "@/components/account/sessions-card";
import { SignInSettings } from "@/components/account/sign-in-settings";
import { TwoFactorCard } from "@/components/account/two-factor-card";
import { AccountRecoveryCodesNotice } from "@/components/staff/recovery-codes-notice";

export const metadata: Metadata = { title: "Security" };

/**
 * Account → Security (v6 L8): email, password, two-factor authentication and
 * sessions.
 */
export default function SecurityPage() {
	return (
		<div className="grid grid-cols-1 gap-12">
			<AccountRecoveryCodesNotice />
			<SignInSettings />
			<TwoFactorCard />
			<SessionsCard />
		</div>
	);
}
