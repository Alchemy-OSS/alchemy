/** @jsxImportSource react */
import { ActionButton, Muted, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { plural } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface OwnershipTransferProps extends BaseEmailProps {
	expiresInDays?: number;
	ownerName: string;
	serverName: string;
	/** The server's settings, where the offer is accepted or declined. */
	settingsUrl: string;
}

/** A server's owner offers to hand the server to this member. */
export function OwnershipTransfer(props: OwnershipTransferProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="A server is being handed to you"
			kicker="Your server"
			preview={`${props.ownerName} wants to make you the owner of "${props.serverName}".`}
			reason={`You're getting this because you help manage a server on ${brand.name}.`}
		>
			<Paragraph>
				{props.ownerName} wants to hand the game server{" "}
				<Strong>{props.serverName}</Strong> on {brand.name} over to you. Nothing
				changes until you accept.
			</Paragraph>
			<Paragraph>
				As the owner you hold the keys: who helps run it, what plan it's on, and
				what happens to its world.
			</Paragraph>
			<ActionButton href={props.settingsUrl}>Review the offer</ActionButton>
			<Muted>
				Sign in and open the server's settings to accept or decline. The offer
				is good for {plural(props.expiresInDays ?? 7, "day")}. Not expecting it?
				Skip this email and nothing happens.
			</Muted>
		</EmailLayout>
	);
}

export const renderOwnershipTransfer = defineEmail(
	"ownership-transfer",
	OwnershipTransfer,
	(props) =>
		`${props.ownerName} wants to make you the owner of "${props.serverName}"`
);
