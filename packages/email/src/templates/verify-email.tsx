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

export interface VerifyEmailProps extends BaseEmailProps {
	/** Minutes until the link expires (Better Auth's default is 60). */
	expiresInMinutes?: number;
	name?: string | null;
	verifyUrl: string;
}

/** Sign-up (and invite acceptance): confirm the address with a link. */
export function VerifyEmail(props: VerifyEmailProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Verify your email"
			kicker="Account"
			preview={`One click and your ${brand.name} account is ready to host.`}
			reason={`You're getting this because this address was used to sign up for ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Welcome aboard. Confirm this address is yours and you're one step away
				from your first server.
			</Paragraph>
			<ActionWithFallback href={props.verifyUrl}>
				Verify email
			</ActionWithFallback>
			<Muted>
				The link works for {formatDuration(props.expiresInMinutes ?? 60)}. Not
				you? Skip this email and the account never gets confirmed.
			</Muted>
		</EmailLayout>
	);
}

export const renderVerifyEmail = defineEmail(
	"verify-email",
	VerifyEmail,
	(_props, brand) => `Verify your email for ${brand.name}`
);
