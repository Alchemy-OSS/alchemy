import { TRIAL } from "@alchemy/shared/plans";

import type { AppConfig } from "../config";
import type { EmailTransport } from "../lib/email";
import type { AppDeps } from "../types";
import type { TurnstileVerifier } from "./turnstile";

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

export const FREE_MINUTES_TOTAL = TRIAL.freeHours * 60;

export interface TrialServiceDeps {
	billing: AppDeps["billing"];
	bus: AppDeps["bus"];
	config: Pick<AppConfig, "publicWebUrl" | "trialEnabled">;
	email: EmailTransport | null;
	queue: AppDeps["queue"];
	store: AppDeps["store"];
	turnstile: TurnstileVerifier;
}
