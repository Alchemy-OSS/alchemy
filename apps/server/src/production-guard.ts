import type { AppConfig } from "./config";

/**
 * Launch guard: "1" lets a `NODE_ENV=production` API boot without real
 * billing. Only for a private staging deploy (Polar sandbox or billing
 * off); every boot logs a warning while it is set. Default off.
 */
export const ALLOW_UNBILLED_PRODUCTION_ENV = "ALLOW_UNBILLED_PRODUCTION";

type ProductionGuardConfig = Pick<
	AppConfig,
	| "billingMode"
	| "nodeEnv"
	| "polarAccessToken"
	| "polarServer"
	| "polarWebhookSecret"
	| "provisionerDriver"
>;

/**
 * `PROVISIONER_DRIVER=none` has no cloud for customer servers, so it boots
 * only while nothing can be sold or started: `SERVER_STARTS_PAUSED=1` and
 * no free trials. Checked in every `NODE_ENV`, and never skipped by
 * `ALLOW_UNBILLED_PRODUCTION`.
 */
export function assertNoneDriver(
	config: Pick<AppConfig, "provisionerDriver" | "startsPaused" | "trialEnabled">
): void {
	if (config.provisionerDriver !== "none") {
		return;
	}
	const problems: string[] = [];
	if (!config.startsPaused) {
		problems.push("SERVER_STARTS_PAUSED must be 1");
	}
	if (config.trialEnabled) {
		problems.push("TRIAL_ENABLED must be 0");
	}
	if (problems.length > 0) {
		throw new Error(
			`Refusing to start with PROVISIONER_DRIVER="none": ${problems.join("; ")}. This driver cannot run customer servers, so none may be sold or started.`
		);
	}
}

/**
 * Why a production API would hand out servers without real payment: one
 * entry per variable. Empty outside production and when billing is live.
 */
export function productionBillingProblems(
	config: ProductionGuardConfig
): string[] {
	if (config.nodeEnv !== "production") {
		return [];
	}
	const problems: string[] = [];
	if (config.billingMode === "disabled") {
		problems.push(
			'BILLING_MODE="disabled" (must be "subscription" or "usage")'
		);
	}
	if (config.polarServer !== "production") {
		problems.push(
			`POLAR_SERVER="${config.polarServer}" (must be "production")`
		);
	}
	if (!config.polarAccessToken) {
		problems.push("POLAR_ACCESS_TOKEN is not set");
	}
	if (!config.polarWebhookSecret) {
		problems.push("POLAR_WEBHOOK_SECRET is not set");
	}
	return problems;
}

/**
 * Refuse to boot a production API that gives servers away: billing must be
 * live ({@link productionBillingProblems}) and the driver must not be
 * `local`. One error names every failing variable.
 * `ALLOW_UNBILLED_PRODUCTION=1` turns the billing problems into a warning;
 * the local driver is refused either way.
 */
export function assertProductionConfig(
	config: ProductionGuardConfig,
	allowUnbilled: boolean,
	warn: (message: string) => void = () => undefined
): void {
	if (config.nodeEnv !== "production") {
		return;
	}
	const billing = productionBillingProblems(config);
	const problems = allowUnbilled ? [] : [...billing];
	if (config.provisionerDriver === "local") {
		problems.push(
			'PROVISIONER_DRIVER="local" (must be "alchemy": the local driver runs game servers as child processes of the API)'
		);
	}
	if (problems.length > 0) {
		const hint =
			billing.length > 0 && !allowUnbilled
				? ` A private staging deploy can set ${ALLOW_UNBILLED_PRODUCTION_ENV}=1 to skip the billing checks; never set it on a public deploy.`
				: "";
		throw new Error(
			`Refusing to start with NODE_ENV=production: ${problems.join("; ")}.${hint}`
		);
	}
	if (allowUnbilled) {
		warn(
			billing.length > 0
				? `${ALLOW_UNBILLED_PRODUCTION_ENV}=1: this production API does NOT bill servers for real (${billing.join("; ")}). Staging only; unset it before taking customers.`
				: `${ALLOW_UNBILLED_PRODUCTION_ENV}=1 is set although billing is live; unset it so a later billing misconfiguration fails the boot.`
		);
	}
}
