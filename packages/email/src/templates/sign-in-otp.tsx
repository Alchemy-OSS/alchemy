/** @jsxImportSource react */
import { CodeBox, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface SignInOtpProps extends BaseEmailProps {
	code: string;
	/** Minutes until the code expires. */
	expiresInMinutes?: number;
}

/** Passwordless sign-in with a one-time code. */
export function SignInOtp(props: SignInOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your sign-in code"
			kicker="Sign in"
			preview="Type it in and you're back at your servers."
		>
			<Greeting />
			<Paragraph>
				Here's your code. Type it in and you're back at your servers.
			</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				It works once, for {formatDuration(props.expiresInMinutes ?? 5)}. Didn't
				try to sign in? Skip this email; nobody gets in without the code.
			</Muted>
		</EmailLayout>
	);
}

export const renderSignInOtp = defineEmail(
	"sign-in-otp",
	SignInOtp,
	(_props, brand) => `Your ${brand.name} sign-in code`
);
