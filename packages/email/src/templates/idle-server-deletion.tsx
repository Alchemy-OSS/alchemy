import { ActionButton, Muted, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDate } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface IdleServerDeletionProps extends BaseEmailProps {
	deletionAt: Date;
	serverName: string;
	serverUrl: string;
	timeZone?: string;
}

/** An unused free server will be deleted (`server.deletion_scheduled`). */
export function IdleServerDeletion(props: IdleServerDeletionProps) {
	const brand = brandOf(props);
	const date = formatDate(props.deletionAt, props.timeZone);
	return (
		<EmailLayout
			brand={brand}
			heading="Your free server will be deleted"
			preview={`"${props.serverName}" will be deleted on ${date}. Wake it once to keep it.`}
		>
			<Paragraph>
				<strong>{props.serverName}</strong> has not been used for a while, so it
				will be deleted on {date}.
			</Paragraph>
			<Paragraph>Want to keep it? Wake it once before then.</Paragraph>
			<ActionButton href={props.serverUrl}>Open the server</ActionButton>
			<Muted>
				Free servers that nobody uses are removed to keep room for others.
			</Muted>
		</EmailLayout>
	);
}

export const renderIdleServerDeletion = defineEmail(
	"idle-server-deletion",
	IdleServerDeletion,
	(props) =>
		`Your free server "${props.serverName}" will be deleted on ${formatDate(props.deletionAt, props.timeZone)}`
);
