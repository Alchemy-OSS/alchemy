/** @jsxImportSource react */
import { ActionButton, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface FlexCreditLowProps extends BaseEmailProps {
	/** Where credits are added (the wallet page). */
	creditsUrl: string;
	/** Whole hours the credit left still pays; 0: the server went to sleep. */
	hoursLeft: number;
	serverName: string;
}

function hoursText(hours: number): string {
	return hours === 1 ? "about 1 more hour" : `about ${hours} more hours`;
}

/** A Flex server's credit runs low, or ran out and it went to sleep (#117). */
export function FlexCreditLow(props: FlexCreditLowProps) {
	const brand = brandOf(props);
	const out = props.hoursLeft <= 0;
	return (
		<EmailLayout
			brand={brand}
			heading={out ? "Out of credit, server asleep" : "Credit running low"}
			kicker="Flex server"
			preview={
				out
					? `"${props.serverName}" went to sleep with its world intact. Add credits to wake it.`
					: `Your credit pays ${hoursText(props.hoursLeft)} of "${props.serverName}".`
			}
			tone={out ? "bad" : "warn"}
		>
			<Paragraph>
				{out ? (
					<>
						Your credit ran out, so <Strong>{props.serverName}</Strong> went to
						sleep. Its world was backed up and is safe.
					</>
				) : (
					<>
						Your credit pays {hoursText(props.hoursLeft)} of{" "}
						<Strong>{props.serverName}</Strong>. When it runs out the server
						goes to sleep; its world is backed up first.
					</>
				)}
			</Paragraph>
			<Paragraph>
				Each hour a Flex server runs is paid from credit before it starts, and
				hours past the monthly cap are free.
			</Paragraph>
			<ActionButton href={props.creditsUrl}>Add credits</ActionButton>
		</EmailLayout>
	);
}

export const renderFlexCreditLow = defineEmail(
	"flex-credit-low",
	FlexCreditLow,
	(props) =>
		props.hoursLeft <= 0
			? `"${props.serverName}" is asleep: out of credit`
			: `Credit for "${props.serverName}" is running low`
);
