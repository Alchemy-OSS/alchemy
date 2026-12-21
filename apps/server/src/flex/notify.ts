import { renderFlexCreditLow } from "@alchemy/email/templates/flex-credit-low";

import { serverBrand } from "../lib/brand";
import { addressed, type EmailTransport, emailBrand } from "../lib/email";
import { takesConsoleCommands } from "../lib/game-rules";
import { createLogger, errorMessage } from "../lib/logger";
import type { ActivityInput } from "../services/activity";
import type { TunnelHub } from "../tunnel/hub";
import type { FlexRecord } from "./store";

const log = createLogger("flex-notify");

/** Activity of a Flex server whose credit runs low. */
export const FLEX_CREDIT_LOW_ACTIVITY = "billing.flex_credit_low";
/** Activity of a Flex server put to sleep for lack of credit. */
export const FLEX_CREDIT_OUT_ACTIVITY = "billing.flex_credit_out";

/** How the owner (and the players) hear that credit runs low or out. */
export interface FlexNotifier {
	creditLow: (record: FlexRecord, hoursLeft: number) => Promise<void>;
	creditOut: (record: FlexRecord) => Promise<void>;
}

export interface FlexNotifyDeps {
	activity: (input: ActivityInput) => Promise<void>;
	email: EmailTransport | null;
	hub: Pick<TunnelHub, "call" | "isConnected">;
	ownerEmail: (userId: string) => Promise<string | null>;
	webUrl: string;
}

/**
 * Warnings of Flex servers (issue #117): an activity entry (the panel's
 * feed), a line in the game's chat for the players on it, and an email to
 * the owner. Each part is best effort; a failure is logged.
 */
export function createFlexNotifier(deps: FlexNotifyDeps): FlexNotifier {
	const say = async (record: FlexRecord, text: string) => {
		if (
			!(deps.hub.isConnected(record.id) && takesConsoleCommands(record.gameId))
		) {
			return;
		}
		await deps.hub
			.call(record.id, "console.command", { command: `say ${text}` })
			.catch((error: unknown) =>
				log.debug("flex warning not said in game", {
					error: errorMessage(error),
					serverId: record.id,
				})
			);
	};
	const mail = async (record: FlexRecord, hoursLeft: number) => {
		const { email } = deps;
		const to = email ? await deps.ownerEmail(record.userId) : null;
		if (!(email && to)) {
			return;
		}
		await renderFlexCreditLow({
			brand: emailBrand(serverBrand(), deps.webUrl),
			creditsUrl: `${deps.webUrl}/account/wallet`,
			hoursLeft,
			serverName: record.name,
		})
			.then((rendered) => email.send(addressed(rendered, to)))
			.catch((error: unknown) =>
				log.warn("flex credit email failed", {
					error: errorMessage(error),
					serverId: record.id,
				})
			);
	};
	return {
		async creditLow(record, hoursLeft) {
			const hours = hoursLeft === 1 ? "1 more hour" : `${hoursLeft} more hours`;
			await deps.activity({
				message: `Credit runs low: it pays about ${hours} of this Flex server`,
				metadata: { hoursLeft },
				serverId: record.id,
				type: FLEX_CREDIT_LOW_ACTIVITY,
			});
			await say(
				record,
				`Server credit runs low (about ${hours}). The owner can add credits to keep it running.`
			);
			await mail(record, hoursLeft);
		},
		async creditOut(record) {
			await deps.activity({
				message: "Out of credit: the Flex server goes to sleep",
				serverId: record.id,
				type: FLEX_CREDIT_OUT_ACTIVITY,
			});
			await say(
				record,
				"Server out of credit: it saves and goes to sleep now. The world is kept."
			);
			await mail(record, 0);
		},
	};
}
