import { CodeBox, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface TwoFactorOtpProps extends BaseEmailProps {
	code: string;
	expiresInMinutes?: number;
	name?: string | null;
}

/** Two-factor by email: the fallback when the authenticator app is not at hand. */
export function TwoFactorOtp(props: TwoFactorOtpProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your two-factor code"
			preview="Enter this code to finish signing in."
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your password was correct. Enter this code to finish signing in to{" "}
				{brand.name}.
			</Paragraph>
			<CodeBox code={props.code} />
			<Muted>
				The code expires in {formatDuration(props.expiresInMinutes ?? 5)}. Do
				not share it with anyone.
			</Muted>
			<Muted>
				If you did not just sign in, someone knows your password. Change it now.
			</Muted>
		</EmailLayout>
	);
}

export const renderTwoFactorOtp = defineEmail(
	"two-factor-otp",
	TwoFactorOtp,
	(_props, brand) => `Your ${brand.name} two-factor code`
);
