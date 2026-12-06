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
			preview={`Choose a new password for your ${brand.name} account.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Someone asked to reset the password of your {brand.name} account. Use
				this link to choose a new one.
			</Paragraph>
			<ActionWithFallback href={props.resetUrl}>
				Choose a new password
			</ActionWithFallback>
			<Muted>
				The link expires in {formatDuration(props.expiresInMinutes ?? 60)}. A
				new password signs out every device.
			</Muted>
			<Muted>
				If you did not ask for this, you can ignore this email. Your password
				stays the same.
			</Muted>
		</EmailLayout>
	);
}

export const renderPasswordReset = defineEmail(
	"password-reset",
	PasswordReset,
	(_props, brand) => `Reset your ${brand.name} password`
);
