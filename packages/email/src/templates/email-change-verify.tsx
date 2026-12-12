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

export interface EmailChangeVerifyProps extends BaseEmailProps {
	/** Minutes until the link expires. */
	expiresInMinutes?: number;
	name?: string | null;
	verifyUrl: string;
}

/** Email change: confirm the new address (sent to the new address). */
export function EmailChangeVerify(props: EmailChangeVerifyProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Confirm your new email"
			kicker="Account"
			preview={`Confirm this address and your ${brand.name} mail lands here from now on.`}
			reason={`You're getting this because someone asked to move their ${brand.name} account to this address.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				New address, same servers. Confirm this one is yours and everything from{" "}
				{brand.name} lands here from now on.
			</Paragraph>
			<ActionWithFallback href={props.verifyUrl}>
				Confirm new email
			</ActionWithFallback>
			<Muted>
				The link works for {formatDuration(props.expiresInMinutes ?? 60)}.
				Didn't change your email? Skip this one and nothing moves.
			</Muted>
		</EmailLayout>
	);
}

export const renderEmailChangeVerify = defineEmail(
	"email-change-verify",
	EmailChangeVerify,
	(_props, brand) => `Confirm your new email for ${brand.name}`
);
