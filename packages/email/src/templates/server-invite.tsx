/** @jsxImportSource react */
import {
	ActionWithFallback,
	Muted,
	Paragraph,
	Strong,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { plural } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface ServerInviteProps extends BaseEmailProps {
	acceptUrl: string;
	expiresInDays?: number;
	inviterName: string;
	serverName: string;
}

/** An owner invited this address to help manage a server. */
export function ServerInvite(props: ServerInviteProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`Join "${props.serverName}"`}
			kicker="Invite"
			preview={`${props.inviterName} wants a hand running a game server on ${brand.name}.`}
			reason={`You're getting this because someone invited this address on ${brand.name}.`}
			tone="good"
		>
			<Paragraph>
				{props.inviterName} invited you to help run the game server{" "}
				<Strong>{props.serverName}</Strong> on {brand.name}. Start it, restart
				it, tweak it: you'll be on the crew.
			</Paragraph>
			<ActionWithFallback href={props.acceptUrl}>
				Accept the invitation
			</ActionWithFallback>
			<Muted>
				The invitation is good for {plural(props.expiresInDays ?? 7, "day")}.
				Not expecting it? Skip this email and nothing happens.
			</Muted>
		</EmailLayout>
	);
}

export const renderServerInvite = defineEmail(
	"server-invite",
	ServerInvite,
	(props) => `${props.inviterName} invited you to "${props.serverName}"`
);
