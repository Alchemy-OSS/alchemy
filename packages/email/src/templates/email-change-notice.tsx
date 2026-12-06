import {
	ActionButton,
	Details,
	Greeting,
	Muted,
	Paragraph,
} from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { formatDateTime, maskEmail } from "../lib/format";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface EmailChangeNoticeProps extends BaseEmailProps {
	name?: string | null;
	/** The new address; the mail shows it masked. */
	newEmail: string;
	requestedAt: Date;
	securityUrl: string;
	timeZone?: string;
}

/** Change email, sent to the old address: a heads-up. */
export function EmailChangeNotice(props: EmailChangeNoticeProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading="Your email is changing"
			preview={`Someone asked to move your ${brand.name} account to a new email.`}
		>
			<Greeting name={props.name} />
			<Paragraph>
				Someone asked to move your {brand.name} account to a new email address.
				The change happens once the new address is confirmed.
			</Paragraph>
			<Details
				rows={[
					{ label: "New email", value: maskEmail(props.newEmail) },
					{
						label: "Asked",
						value: formatDateTime(props.requestedAt, props.timeZone),
					},
				]}
			/>
			<Paragraph>If this was you, there is nothing else to do.</Paragraph>
			<Paragraph>
				If it was not you, change your password now and sign out the devices you
				do not know.
			</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
			<Muted>After the change, mail goes to the new address only.</Muted>
		</EmailLayout>
	);
}

export const renderEmailChangeNotice = defineEmail(
	"email-change-notice",
	EmailChangeNotice,
	(_props, brand) => `Your ${brand.name} email is changing`
);
