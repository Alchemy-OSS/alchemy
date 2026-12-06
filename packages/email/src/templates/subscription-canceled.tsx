import { ActionButton, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface SubscriptionCanceledProps extends BaseEmailProps {
	/** Server settings, where the plan can be resumed. */
	billingUrl: string;
	/** End of the paid period when the server stays online until then; null = now. */
	endsAt?: Date | null;
	serverName: string;
	timeZone?: string;
}

/** The subscription of a server was canceled (`billing.canceled`). */
export function SubscriptionCanceled(props: SubscriptionCanceledProps) {
	const brand = brandOf(props);
	const until = props.endsAt ? formatDate(props.endsAt, props.timeZone) : null;
	return (
		<EmailLayout
			brand={brand}
			heading="Subscription canceled"
			preview={`The subscription for "${props.serverName}" is canceled.`}
		>
			<Paragraph>
				The subscription for <strong>{props.serverName}</strong> is canceled.{" "}
				{until
					? `The server stays online until ${until}.`
					: "The server stops now."}
			</Paragraph>
			<Paragraph>
				Changed your mind? You can resume it from the server settings.
			</Paragraph>
			<ActionButton href={props.billingUrl}>Open server settings</ActionButton>
			<Muted>Your game data stays until the server is deleted.</Muted>
		</EmailLayout>
	);
}

export const renderSubscriptionCanceled = defineEmail(
	"subscription-canceled",
	SubscriptionCanceled,
	(props) => `Your subscription for "${props.serverName}" is canceled`
);
