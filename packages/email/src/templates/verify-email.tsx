import {
	ActionWithFallback,
	Greeting,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface VerifyEmailProps extends BaseEmailProps {
	/** Minutes until the link expires (Better Auth's default is 60). */
	expiresInMinutes?: number;
	name?: string | null;
	verifyUrl: string;
}

/** Sign-up: confirm the address with a link. */
export function VerifyEmail(props: VerifyEmailProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Verify your email"
			preview={`Confirm your email to finish setting up ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Confirm that this address is yours to finish setting up your{" "}
				{brand.name} account.
			</Paragraph>
			<ActionWithFallback href={props.verifyUrl}>
				Verify email
			</ActionWithFallback>
			<Muted>
				The link expires in {formatDuration(props.expiresInMinutes ?? 60)}. If
				you did not create an account, you can ignore this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderVerifyEmail = defineEmail(
	"verify-email",
	VerifyEmail,
	(_props, brand) => `Verify your email for ${brand.name}`
);
