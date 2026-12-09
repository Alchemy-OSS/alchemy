import { CodeBox, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface SignInOtpProps extends BaseEmailProps {
	code: string;
	expiresInMinutes?: number;
}

/** Email OTP sign-in. */
export function SignInOtp(props: SignInOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your sign-in code"
			preview={`Enter this code to sign in to ${brand.name}.`}
		>
			<Paragraph>Enter this code to sign in to {brand.name}.</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				The code expires in {formatDuration(props.expiresInMinutes ?? 5)}. Do
				not share it with anyone. If you did not try to sign in, you can ignore
				this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderSignInOtp = defineEmail(
	"sign-in-otp",
	SignInOtp,
	(_props, brand) => `Your ${brand.name} sign-in code`
);
