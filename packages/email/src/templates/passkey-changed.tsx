/** @jsxImportSource react */
import {
	ActionButton,
	Details,
	Greeting,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDateTime } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PasskeyChangedProps extends BaseEmailProps {
	change: "added" | "deleted";
	changedAt: Date;
	name?: string | null;
	/** The account's security page. */
	securityUrl: string;
	timeZone?: string;
}

/** After a passkey was added to an account, or deleted from it. */
export function PasskeyChanged(props: PasskeyChangedProps) {
	const brand = brandOf(props);
	const added = props.change === "added";
	return (
		<EmailLayout
			brand={brand}
			heading={added ? "A passkey was added" : "A passkey was deleted"}
			kicker="Security"
			preview={
				added
					? `A new passkey can now sign in to your ${brand.name} account.`
					: `A passkey can no longer sign in to your ${brand.name} account.`
			}
			tone="good"
		>
			<Greeting name={props.name} />
			<Paragraph>
				{added
					? `A new passkey can now sign in to your ${brand.name} account.`
					: `One of the passkeys of your ${brand.name} account was deleted. It can't sign in any more.`}{" "}
				If that was you, you're all set.
			</Paragraph>
			<Details
				rows={[
					{
						label: "When",
						value: formatDateTime(props.changedAt, props.timeZone),
					},
				]}
			/>
			<Paragraph>
				{added
					? "Wasn't you? Delete the passkey, then change your password and sign out every other device. A new password alone does not remove a passkey."
					: "Wasn't you? Change your password now and sign out every other device."}
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
			<Muted>We send this every time, just so nothing changes quietly.</Muted>
		</EmailLayout>
	);
}

export const renderPasskeyChanged = defineEmail(
	"passkey-changed",
	PasskeyChanged,
	({ change }, brand) =>
		change === "added"
			? `A passkey was added to your ${brand.name} account`
			: `A passkey was deleted from your ${brand.name} account`
);
