import { ActionWithFallback, Muted, Paragraph } from "../components/blocks";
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
			preview={`${props.inviterName} invited you to help manage a game server.`}
			reason={`You get this email because someone invited this address on ${brand.name}.`}
		>
			<Paragraph>
				{props.inviterName} invited you to help manage the game server{" "}
				<strong>{props.serverName}</strong> on {brand.name}.
			</Paragraph>
			<ActionWithFallback href={props.acceptUrl}>
				Accept the invitation
			</ActionWithFallback>
			<Muted>
				The invitation expires in {plural(props.expiresInDays ?? 7, "day")}. If
				you did not expect it, you can ignore this email.
			</Muted>
		</EmailLayout>
	);
}

export const renderServerInvite = defineEmail(
	"server-invite",
	ServerInvite,
	(props) => `${props.inviterName} invited you to "${props.serverName}"`
);
