import { CodeBox, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface VerifyEmailOtpProps extends BaseEmailProps {
	code: string;
	expiresInMinutes?: number;
	name?: string | null;
}

/** Sign-up: confirm the address with a one-time code. */
export function VerifyEmailOtp(props: VerifyEmailOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Verify your email"
			preview="Enter this code to confirm your email."
		>
			<Greeting name={props.name} />
			<Paragraph>
				Enter this code in {brand.name} to confirm that this address is yours.
			</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				The code expires in {formatDuration(props.expiresInMinutes ?? 10)}. If
				you did not create an account, you can ignore this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderVerifyEmailOtp = defineEmail(
	"verify-email-otp",
	VerifyEmailOtp,
	(_props, brand) => `Your ${brand.name} verification code`
);
