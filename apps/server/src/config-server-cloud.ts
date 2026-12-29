import type { AppConfig } from "./config";
import type { CoercedEnvSchema } from "./env";

/**
 * The cloud whose locations customers buy servers in (`SERVER_CLOUD`):
 * Hetzner's locations, or the Azure regions of `AZURE_LOCATION` and
 * `AZURE_REGIONS` (`@alchemy/shared/locations` `AZURE_LOCATION_IDS`).
 */
export type ServerCloud = "hetzner" | "azure";

/** `SERVER_CLOUD`, else Azure when the provisioner runs on Azure. */
export function serverCloudOf(env: CoercedEnvSchema): ServerCloud {
	return (
		env.SERVER_CLOUD ??
		(env.PROVISIONER_DRIVER === "azure" ? "azure" : "hetzner")
	);
}

/**
 * `SERVER_CLOUD=azure` sells the Azure regions of the `AZURE_*` block, so
 * it needs that block, and a driver that runs customer servers there:
 * `azure`, or `local` (simulated servers). `none` runs none and sells none.
 */
export function assertServerCloud(
	config: Pick<AppConfig, "azure" | "provisionerDriver" | "serverCloud">
): void {
	if (config.serverCloud !== "azure") {
		return;
	}
	if (!config.azure) {
		throw new Error(
			"SERVER_CLOUD=azure needs the AZURE_* variables (its regions are AZURE_LOCATION and AZURE_REGIONS)"
		);
	}
	if (!["azure", "local", "none"].includes(config.provisionerDriver)) {
		throw new Error(
			`SERVER_CLOUD=azure needs PROVISIONER_DRIVER=azure (or local, or none), not "${config.provisionerDriver}"`
		);
	}
}
