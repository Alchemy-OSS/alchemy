import { ActionWithFallback, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDuration } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface MagicLinkProps extends BaseEmailProps {
	expiresInMinutes?: number;
	signInUrl: string;
}

/** Magic link sign-in. */
export function MagicLink(props: MagicLinkProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`Sign in to ${brand.name}`}
			preview="Use this link to sign in. It works once."
		>
			<Paragraph>Use this link to sign in. It works once.</Paragraph>
			<ActionWithFallback href={props.signInUrl}>Sign in</ActionWithFallback>
			<Muted>
				The link expires in {formatDuration(props.expiresInMinutes ?? 5)}. If
				you did not try to sign in, you can ignore this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderMagicLink = defineEmail(
	"magic-link",
	MagicLink,
	(_props, brand) => `Sign in to ${brand.name}`
);
