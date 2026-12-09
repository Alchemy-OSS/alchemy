import { ActionButton, Details, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface ChannelDisabledProps extends BaseEmailProps {
	/** "Discord webhook", "Email to ops@...". */
	channelLabel: string;
	lastError?: string | null;
	serverName: string;
	/** Server settings, notifications section. */
	settingsUrl: string;
}

/** A notification channel failed repeatedly and was turned off. */
export function ChannelDisabled(props: ChannelDisabledProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="A notification channel was turned off"
			preview={`Notifications for "${props.serverName}" failed and were turned off.`}
		>
			<Paragraph>
				The notification channel <strong>{props.channelLabel}</strong> of{" "}
				<strong>{props.serverName}</strong> failed several times in a row, so we
				turned it off.
			</Paragraph>
			{props.lastError ? (
				<Details rows={[{ label: "Last error", value: props.lastError }]} />
			) : null}
			<Paragraph>Fix the destination, then turn the channel back on.</Paragraph>
			<ActionButton href={props.settingsUrl}>
				Open notification settings
			</ActionButton>
		</EmailLayout>
	);
}

export const renderChannelDisabled = defineEmail(
	"channel-disabled",
	ChannelDisabled,
	(props) => `Notifications for "${props.serverName}" were turned off`
);
