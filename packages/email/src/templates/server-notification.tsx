/** @jsxImportSource react */
import { ActionButton, Details, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import type { Tone } from "../components/theme";
import { formatDateTime } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface ServerNotificationProps extends BaseEmailProps {
	/** Event label, e.g. "Server crashed". */
	eventLabel: string;
	message: string;
	occurredAt: Date;
	panelUrl: string;
	serverName: string;
	/** Colours the kicker dot; "info" when left out. */
	severity?: "critical" | "info" | "warning";
	/** A test send from the channel settings. */
	test?: boolean;
	timeZone?: string;
}

const SEVERITY_TONE: Record<
	NonNullable<ServerNotificationProps["severity"]>,
	Tone
> = {
	critical: "bad",
	info: "neutral",
	warning: "warn",
};

/** A server event sent to an email notification channel. */
export function ServerNotification(props: ServerNotificationProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`${props.test ? "Test: " : ""}${props.eventLabel}`}
			kicker={props.test ? "Test notification" : "Server alert"}
			preview={props.message}
			reason="You're getting this because a notification channel of this server sends email here."
			tone={props.test ? "good" : SEVERITY_TONE[props.severity ?? "info"]}
		>
			<Paragraph>{props.message}</Paragraph>
			<Details
				rows={[
					{ label: "Server", value: props.serverName },
					{
						label: "When",
						value: formatDateTime(props.occurredAt, props.timeZone),
					},
				]}
			/>
			<ActionButton href={props.panelUrl}>Open the panel</ActionButton>
			{props.test ? (
				<Muted>Just a test. If you can read this, your channel works.</Muted>
			) : null}
		</EmailLayout>
	);
}

export const renderServerNotification = defineEmail(
	"server-notification",
	ServerNotification,
	(props) =>
		`${props.test ? "[Test] " : ""}${props.eventLabel}: ${props.serverName}`
);
