import { ActionButton, Paragraph } from "../components/blocks";
import { EmailLayout } from "../components/layout";
import { type BaseEmailProps, brandOf, defineEmail } from "../lib/render";

export interface PlanRetiredProps extends BaseEmailProps {
	planName: string;
	serverName: string;
	/** Server settings, where the plan is changed. */
	settingsUrl: string;
	/** The plan that replaces it; null when there is none. */
	successorPlanName?: string | null;
}

/** The server's plan is no longer sold (`server.plan_retired`). */
export function PlanRetired(props: PlanRetiredProps) {
	const brand = brandOf(props);
	return (
		<EmailLayout
			brand={brand}
			heading={`The ${props.planName} plan is retired`}
			preview={`"${props.serverName}" keeps running on ${props.planName}.`}
		>
			<Paragraph>
				The {props.planName} plan is no longer offered to new servers.{" "}
				<strong>{props.serverName}</strong> keeps running on it.
			</Paragraph>
			{props.successorPlanName ? (
				<Paragraph>
					Moving it to {props.successorPlanName} is free and keeps its data.
				</Paragraph>
			) : null}
			<ActionButton href={props.settingsUrl}>Change the plan</ActionButton>
		</EmailLayout>
	);
}

export const renderPlanRetired = defineEmail(
	"plan-retired",
	PlanRetired,
	(props) => `${props.planName} is retired: your server "${props.serverName}"`
);
