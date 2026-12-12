/** @jsxImportSource react */
import { ActionButton, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface TrialEndedProps extends BaseEmailProps {
	planName: string;
	serverName: string;
	serverUrl: string;
}

/** The trial server moved to a paid plan (`trial.ended`). */
export function TrialEnded(props: TrialEndedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your server is on a paid plan"
			kicker="Billing"
			preview={`"${props.serverName}" now runs on ${props.planName}. Same world, same address.`}
			tone="good"
		>
			<Paragraph>
				Your free trial is over and <Strong>{props.serverName}</Strong> now runs
				on the {props.planName} plan. Nothing else changed: same address, same
				world, same settings.
			</Paragraph>
			<Paragraph>Glad you're sticking around.</Paragraph>
			<ActionButton href={props.serverUrl}>Open the server</ActionButton>
		</EmailLayout>
	);
}

export const renderTrialEnded = defineEmail(
	"trial-ended",
	TrialEnded,
	(props) => `"${props.serverName}" is now on the ${props.planName} plan`
);
