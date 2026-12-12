/** @jsxImportSource react */
import {
	ActionWithFallback,
	Greeting,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PasswordResetProps extends BaseEmailProps {
	/** Minutes until the link expires. */
	expiresInMinutes?: number;
	name?: string | null;
	resetUrl: string;
}

/** Forgot password: a link to choose a new one. */
export function PasswordReset(props: PasswordResetProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Reset your password"
			kicker="Security"
			preview="Pick a new password and get back to your servers."
		>
			<Greeting name={props.name} />
			<Paragraph>
				Someone asked for a new password for your {brand.name} account.
				Hopefully you. Pick a new one and get back to your servers.
			</Paragraph>
			<ActionWithFallback href={props.resetUrl}>
				Choose a new password
			</ActionWithFallback>
			<Muted>
				The link works for {formatDuration(props.expiresInMinutes ?? 60)}, and
				using it signs out every device. Didn't ask? Skip this email and your
				password stays as it is.
			</Muted>
		</EmailLayout>
	);
}

export const renderPasswordReset = defineEmail(
	"password-reset",
	PasswordReset,
	(_props, brand) => `Reset your ${brand.name} password`
);
