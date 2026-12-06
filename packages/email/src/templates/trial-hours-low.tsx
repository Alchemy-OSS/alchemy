import { ActionButton, Paragraph } from "../components/blocks";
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
			preview={
				usedUp
					? `"${props.serverName}" is asleep. Pick a plan to keep playing.`
					: `${hoursText(props.hoursLeft)} left on "${props.serverName}".`
			}
		>
			<Paragraph>
				{usedUp ? (
					<>
						Your free trial hours are used up, so{" "}
						<strong>{props.serverName}</strong> went to sleep. Your game data is
						kept.
					</>
				) : (
					<>
						<strong>{props.serverName}</strong> has {hoursText(props.hoursLeft)}{" "}
						left in its trial.
					</>
				)}
			</Paragraph>
			<Paragraph>
				Pick a plan to keep playing. The server keeps its world and settings.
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
