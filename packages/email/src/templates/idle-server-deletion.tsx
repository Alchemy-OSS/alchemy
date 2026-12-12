/** @jsxImportSource react */
import { ActionButton, Muted, Paragraph, Strong } from "../components/blocks";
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
			heading="Your free server misses you"
			kicker="Your server"
			preview={`"${props.serverName}" will be deleted on ${date}. Wake it once to keep it.`}
			tone="warn"
		>
			<Paragraph>
				<Strong>{props.serverName}</Strong> hasn't been played in a while, so it
				will be deleted on <Strong>{date}</Strong>.
			</Paragraph>
			<Paragraph>
				Want to keep it? Wake it once before then and it stays.
			</Paragraph>
			<ActionButton href={props.serverUrl}>Open the server</ActionButton>
			<Muted>
				Free servers nobody uses are cleared out to make room for new players.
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
