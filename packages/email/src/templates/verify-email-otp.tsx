/** @jsxImportSource react */
import { CodeBox, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface VerifyEmailOtpProps extends BaseEmailProps {
	code: string;
	/** Minutes until the code expires. */
	expiresInMinutes?: number;
	name?: string | null;
}

/** Sign-up: confirm the address with a one-time code. */
export function VerifyEmailOtp(props: VerifyEmailOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your verification code"
			kicker="Account"
			preview="Enter it to confirm your email. Then the fun part."
			reason={`You're getting this because this address was used to sign up for ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Enter this code to confirm your email. It's the last step before the fun
				part.
			</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				It works for {formatDuration(props.expiresInMinutes ?? 10)}. Not you?
				Skip this email; without the code nothing happens.
			</Muted>
		</EmailLayout>
	);
}

export const renderVerifyEmailOtp = defineEmail(
	"verify-email-otp",
	VerifyEmailOtp,
	(_props, brand) => `Your ${brand.name} verification code`
);
