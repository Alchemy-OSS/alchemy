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

export type TwoStepChange = "codes" | "disabled" | "enabled" | "reset";

export interface TwoStepChangedProps extends BaseEmailProps {
	change: TwoStepChange;
	changedAt: Date;
	name?: string | null;
	/** The account's security page. */
	securityUrl: string;
	timeZone?: string;
}

interface Wording {
	heading: string;
	/** What happened, about an account of `brand`. */
	text: (brand: string) => string;
	/** What to do when it was somebody else. */
	unknown: string;
}

const CHANGE_PASSWORD =
	"Wasn't you? Change your password now and sign out every other device.";

const WORDING: Record<TwoStepChange, Wording> = {
	codes: {
		heading: "New one-time codes were made",
		text: (brand) =>
			`Your ${brand} account has a new set of one-time codes. The old codes don't work any more.`,
		unknown: CHANGE_PASSWORD,
	},
	disabled: {
		heading: "Two-step sign-in was turned off",
		text: (brand) =>
			`Your ${brand} account no longer asks for an authenticator code at sign-in.`,
		unknown: CHANGE_PASSWORD,
	},
	enabled: {
		heading: "Two-step sign-in was turned on",
		text: (brand) =>
			`Your ${brand} account now asks for an authenticator code at sign-in.`,
		unknown: CHANGE_PASSWORD,
	},
	reset: {
		heading: "Your two-step sign-in was reset",
		text: (brand) =>
			`An admin removed the authenticator, passkeys and one-time codes of your ${brand} account, turned off its API keys and signed it out everywhere. Sign in with your password, set them up again and turn on the keys you still need.`,
		unknown:
			"Didn't ask for this? Tell the other admins, then change your password.",
	},
};

/** After the second step of an account's sign-in changed. */
export function TwoStepChanged(props: TwoStepChangedProps) {
	const brand = brandOf(props);
	const wording = WORDING[props.change];
	return (
		<EmailLayout
			brand={brand}
			heading={wording.heading}
			kicker="Security"
			preview={wording.text(brand.name)}
			tone="good"
		>
			<Greeting name={props.name} />
			<Paragraph>{wording.text(brand.name)}</Paragraph>
			<Details
				rows={[
					{
						label: "When",
						value: formatDateTime(props.changedAt, props.timeZone),
					},
				]}
			/>
			<Paragraph>{wording.unknown}</Paragraph>
			<ActionButton href={props.securityUrl}>Review security</ActionButton>
			<Muted>We send this every time, just so nothing changes quietly.</Muted>
		</EmailLayout>
	);
}

export const renderTwoStepChanged = defineEmail(
	"two-step-changed",
	TwoStepChanged,
	({ change }, brand) => `${brand.name}: ${WORDING[change].heading}`
);
