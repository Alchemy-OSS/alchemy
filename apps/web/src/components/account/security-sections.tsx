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
 * The security sections that wait for their auth wiring: each shows only
 * once the page passes its data and handlers, so an unwired section never
 * reaches users. Two-factor and sessions are wired already (TwoFactorCard,
 * SessionsCard) and render on their own.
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
