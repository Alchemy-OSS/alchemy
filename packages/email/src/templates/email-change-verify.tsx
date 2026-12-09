import {
	ActionWithFallback,
	Greeting,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface EmailChangeVerifyProps extends BaseEmailProps {
	expiresInMinutes?: number;
	name?: string | null;
	verifyUrl: string;
}

/** Change email, sent to the new address: confirm it. */
export function EmailChangeVerify(props: EmailChangeVerifyProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Confirm your new email"
			preview={`Confirm this address for your ${brand.name} account.`}
			reason={`You get this email because someone asked to use this address for an account with ${brand.name}.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				You asked to use this address for your {brand.name} account. Confirm it
				to finish the change. Until then, your old address stays in use.
			</Paragraph>
			<ActionWithFallback href={props.verifyUrl}>
				Confirm new email
			</ActionWithFallback>
			<Muted>
				The link expires in {formatDuration(props.expiresInMinutes ?? 60)}. If
				you did not ask for this, you can ignore this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderEmailChangeVerify = defineEmail(
	"email-change-verify",
	EmailChangeVerify,
	(_props, brand) => `Confirm your new email for ${brand.name}`
);
