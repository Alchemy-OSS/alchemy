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

export interface MagicLinkProps extends BaseEmailProps {
	/** Minutes until the link expires. */
	expiresInMinutes?: number;
	signInUrl: string;
}

/** Passwordless sign-in with a link. */
export function MagicLink(props: MagicLinkProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`Sign in to ${brand.name}`}
			kicker="Sign in"
			preview="One tap and you're in. No password to remember."
		>
			<Greeting />
			<Paragraph>
				Tap the button and you're in. No password to remember, no password to
				forget.
			</Paragraph>
			<ActionWithFallback href={props.signInUrl}>Sign in</ActionWithFallback>
			<Muted>
				The link works once, for {formatDuration(props.expiresInMinutes ?? 5)}.
				Didn't try to sign in? Skip this email; nobody gets in without the link.
			</Muted>
		</EmailLayout>
	);
}

export const renderMagicLink = defineEmail(
	"magic-link",
	MagicLink,
	(_props, brand) => `Sign in to ${brand.name}`
);
