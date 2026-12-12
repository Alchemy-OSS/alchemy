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

export interface PasswordChangedProps extends BaseEmailProps {
	changedAt: Date;
	name?: string | null;
	/** The account's security page. */
	securityUrl: string;
	timeZone?: string;
}

/** After a password change or reset. */
export function PasswordChanged(props: PasswordChangedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your password was changed"
			kicker="Security"
			preview={`The password of your ${brand.name} account just changed.`}
			tone="good"
		>
			<Greeting name={props.name} />
			<Paragraph>
				The password of your {brand.name} account just changed. If that was you,
				you're all set and there's nothing to do.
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
				Wasn't you? Reset your password right away, then sign out the devices
				you don't recognise.
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
			<Muted>We send this every time, just so nothing changes quietly.</Muted>
		</EmailLayout>
	);
}

export const renderPasswordChanged = defineEmail(
	"password-changed",
	PasswordChanged,
	(_props, brand) => `Your ${brand.name} password was changed`
);
