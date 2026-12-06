import { ActionButton, Muted, Paragraph } from "../components/blocks";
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
			preview={`${props.ownerName} wants to make you the owner of "${props.serverName}".`}
		>
			<Paragraph>
				{props.ownerName} wants to hand the game server{" "}
				<strong>{props.serverName}</strong> over to you. Nothing changes until
				you accept.
			</Paragraph>
			<Paragraph>
				As the owner, you decide who can manage the server and what happens to
				it.
			</Paragraph>
			<ActionButton href={props.settingsUrl}>Review the offer</ActionButton>
			<Muted>
				The offer expires in {plural(props.expiresInDays ?? 7, "day")}. If you
				did not expect it, you can ignore this email.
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
