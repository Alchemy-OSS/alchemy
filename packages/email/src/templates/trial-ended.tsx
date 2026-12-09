import { ActionButton, Paragraph } from "../components/blocks";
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
			preview={`"${props.serverName}" now runs on ${props.planName}.`}
		>
			<Paragraph>
				Your free trial ended and <strong>{props.serverName}</strong> now runs
				on the {props.planName} plan. Nothing else changed: same address, same
				world, same settings.
			</Paragraph>
			<ActionButton href={props.serverUrl}>Open the server</ActionButton>
		</EmailLayout>
	);
}

export const renderTrialEnded = defineEmail(
	"trial-ended",
	TrialEnded,
	(props) => `"${props.serverName}" is now on the ${props.planName} plan`
);
