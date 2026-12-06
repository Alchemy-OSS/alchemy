import { ActionButton, Greeting, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface WelcomeProps extends BaseEmailProps {
	name?: string | null;
	/** Where a new account starts: the deploy page or the dashboard. */
	startUrl: string;
}

/** After sign-up (and email verification). */
export function Welcome(props: WelcomeProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`Welcome to ${brand.name}`}
			preview="Your account is ready. Start your first game server."
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your account is ready. Pick a game, choose a region and your server is
				up in a few minutes.
			</Paragraph>
			<Paragraph>
				Servers sleep when nobody plays and wake again when you need them, so an
				empty server costs a fraction of a running one.
			</Paragraph>
			<ActionButton href={props.startUrl}>Start a server</ActionButton>
			<Muted>Questions? The Help link below reaches a real person.</Muted>
		</EmailLayout>
	);
}

export const renderWelcome = defineEmail(
	"welcome",
	Welcome,
	(_props, brand) => `Welcome to ${brand.name}`
);
