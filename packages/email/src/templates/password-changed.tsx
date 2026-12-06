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
	/** Account security page (sessions, two-factor). */
	securityUrl: string;
	timeZone?: string;
}

/** Notice after a password change or reset. */
export function PasswordChanged(props: PasswordChangedProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your password was changed"
			preview={`The password of your ${brand.name} account was changed.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				The password of your {brand.name} account was changed.
			</Paragraph>
			<Details
				rows={[
					{
						label: "When",
						value: formatDateTime(props.changedAt, props.timeZone),
					},
				]}
			/>
			<Paragraph>If this was you, there is nothing else to do.</Paragraph>
			<Paragraph>
				If it was not you, reset your password now, then sign out the devices
				you do not know.
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
			<Muted>We send this notice for every password change.</Muted>
		</EmailLayout>
	);
}

export const renderPasswordChanged = defineEmail(
	"password-changed",
	PasswordChanged,
	(_props, brand) => `Your ${brand.name} password was changed`
);
