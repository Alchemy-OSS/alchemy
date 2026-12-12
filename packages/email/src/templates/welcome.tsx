/** @jsxImportSource react */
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
			kicker="Welcome"
			preview="Your account is ready. Your first server is a few clicks away."
			tone="good"
		>
			<Greeting name={props.name} />
			<Paragraph>
				Your account is ready. Pick a game, pick a region, and your server is up
				in a few minutes.
			</Paragraph>
			<Paragraph>
				When nobody plays, it goes to sleep and keeps its world. When someone
				joins, it wakes up. You only pay for the hours you actually play.
			</Paragraph>
			<ActionButton href={props.startUrl}>Start a server</ActionButton>
			<Muted>Stuck on anything? The help link below reaches real people.</Muted>
		</EmailLayout>
	);
}

export const renderWelcome = defineEmail(
	"welcome",
	Welcome,
	(_props, brand) => `Welcome to ${brand.name}`
);
