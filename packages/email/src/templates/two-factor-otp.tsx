/** @jsxImportSource react */
import { CodeBox, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface TwoFactorOtpProps extends BaseEmailProps {
	code: string;
	/** Minutes until the code expires. */
	expiresInMinutes?: number;
	name?: string | null;
}

/** Second sign-in step by email. */
export function TwoFactorOtp(props: TwoFactorOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your two-factor code"
			kicker="Sign in"
			preview="Your password checked out. One more step."
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your password checked out. Enter this code to finish signing in.
			</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				It works for {formatDuration(props.expiresInMinutes ?? 5)}. Didn't just
				sign in? Then someone else knows your password: change it now.
			</Muted>
		</EmailLayout>
	);
}

export const renderTwoFactorOtp = defineEmail(
	"two-factor-otp",
	TwoFactorOtp,
	(_props, brand) => `Your ${brand.name} two-factor code`
);
