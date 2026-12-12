/** @jsxImportSource react */
import { ActionButton, Paragraph, Strong } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface TrialHoursLowProps extends BaseEmailProps {
	/** Free hours left; 0 means used up (the server hibernated). */
	hoursLeft: number;
	serverName: string;
	/** Server settings, where a paid plan is picked. */
	upgradeUrl: string;
}

function hoursText(hours: number): string {
	return hours === 1 ? "1 free hour" : `${hours} free hours`;
}

/** Free trial hours run low or out (`trial.hours_low`). */
export function TrialHoursLow(props: TrialHoursLowProps) {
	const brand = brandOf(props);
	const usedUp = props.hoursLeft <= 0;
	return (
		<EmailLayout
			brand={brand}
			heading={
				usedUp ? "Your free hours are used up" : "Free hours running low"
			}
			kicker="Free trial"
			preview={
				usedUp
					? `"${props.serverName}" is asleep with its world intact. Pick a plan to keep playing.`
					: `${hoursText(props.hoursLeft)} left on "${props.serverName}".`
			}
			tone={usedUp ? "bad" : "warn"}
		>
			<Paragraph>
				{usedUp ? (
					<>
						That's the last of the free hours, so{" "}
						<Strong>{props.serverName}</Strong> went to sleep. Its world is
						tucked in safe and sound.
					</>
				) : (
					<>
						<Strong>{props.serverName}</Strong> has {hoursText(props.hoursLeft)}{" "}
						left in its trial. Good session so far, we hope.
					</>
				)}
			</Paragraph>
			<Paragraph>
				Pick a plan to keep playing. The server keeps its world and settings,
				and still sleeps when nobody's on.
			</Paragraph>
			<ActionButton href={props.upgradeUrl}>Choose a plan</ActionButton>
		</EmailLayout>
	);
}

export const renderTrialHoursLow = defineEmail(
	"trial-hours-low",
	TrialHoursLow,
	(props) =>
		props.hoursLeft <= 0
			? `Your free hours on "${props.serverName}" are used up`
			: `${hoursText(props.hoursLeft)} left on "${props.serverName}"`
);
