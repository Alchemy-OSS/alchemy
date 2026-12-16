"use client";

import { EmailSection, type EmailSectionProps } from "./email-section";
import { PasskeysSection, type PasskeysSectionProps } from "./passkeys-section";
import { PasswordSection, type PasswordSectionProps } from "./password-section";

export interface SecuritySectionsProps {
	email?: EmailSectionProps;
	passkeys?: PasskeysSectionProps;
	password?: PasswordSectionProps;
}

/**
 * Email, password and passkeys. Each shows only when it gets its data and
 * handlers (`SignInSettings` on the live page), so an unwired section never
 * reaches users. Two-factor and sessions load their own data (TwoFactorCard,
 * SessionsCard).
 */
export function SecuritySections({
	email,
	passkeys,
	password,
}: SecuritySectionsProps) {
	return (
		<>
			{email ? <EmailSection {...email} /> : null}
			{password ? <PasswordSection {...password} /> : null}
			{passkeys ? <PasskeysSection {...passkeys} /> : null}
		</>
	);
}
