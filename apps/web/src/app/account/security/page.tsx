import type { Metadata } from "next";

import { SessionsCard } from "@/components/account/sessions-card";
import { SignInSettings } from "@/components/account/sign-in-settings";
import { TwoFactorCard } from "@/components/account/two-factor-card";

export const metadata: Metadata = { title: "Security" };

/**
 * Account → Security (v6 L8): email, password, two-factor authentication and
 * sessions.
 */
export default function SecurityPage() {
	return (
		<div className="grid grid-cols-1 gap-12">
			<SignInSettings />
			<TwoFactorCard />
			<SessionsCard />
		</div>
	);
}
