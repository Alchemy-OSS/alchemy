import type { Metadata } from "next";

import { SecuritySections } from "@/components/account/security-sections";
import { SessionsCard } from "@/components/account/sessions-card";
import { TwoFactorCard } from "@/components/account/two-factor-card";

export const metadata: Metadata = { title: "Security" };

/**
 * Account → Security (v6 L8): two-factor authentication and sessions. Email,
 * password and passkeys show once their data and handlers are passed to
 * `SecuritySections`.
 */
export default function SecurityPage() {
	return (
		<div className="grid grid-cols-1 gap-12">
			<SecuritySections />
			<TwoFactorCard />
			<SessionsCard />
		</div>
	);
}
