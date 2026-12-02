import type { HealthReadyDto } from "@alchemy/shared/api";
import { OVH_REGIONS, ovhLocationsFor } from "@alchemy/shared/ovh";
import type { ProviderSettings } from "@alchemy/shared/providers";

import type { AppConfig } from "../config";
import type { OvhCloudApi } from "../provisioner/drivers/ovh/api";
import type { OvhInboundFilter } from "../provisioner/drivers/ovh/inbound";
import type { OvhSettings } from "./ovh-config";

/**
 * The two OVH pieces built from the settings: the signed API client and
 * the inbound filter. OVH only turns on when the settings are present and
 * both pieces are built in (see {@link createOvhRuntime}).
 */
export interface OvhParts {
	api: OvhCloudApi;
	inbound: OvhInboundFilter;
}

export type OvhPartsFactory = (settings: OvhSettings) => OvhParts;

/** OVH while it is on (`deps.ovh`). */
export interface OvhRuntime extends OvhParts {
	settings: OvhSettings;
}

/** OVH on: settings present and the parts built in; otherwise null (off). */
export function createOvhRuntime(
	settings: OvhSettings | null,
	factory: OvhPartsFactory | undefined
): OvhRuntime | null {
	if (!(settings && factory)) {
		return null;
	}
	return { ...factory(settings), settings };
}

/** Which providers can open locations (shared `isLocationOpenWith` input). */
export function providerSettingsOf(
	ovh: OvhRuntime | null | undefined
): ProviderSettings {
	return { ovhEndpoint: ovh?.settings.endpoint ?? null };
}

type ProvidersHealth = NonNullable<HealthReadyDto["providers"]>;

/** `providers` of /health/ready: on or off, and why (never a credential). */
export function providersHealth(
	config: Pick<AppConfig, "hcloudToken" | "ovh" | "provisionerDriver">,
	ovh: OvhRuntime | null | undefined
): ProvidersHealth {
	const hetznerOn =
		config.provisionerDriver === "alchemy" && Boolean(config.hcloudToken);
	return {
		hetzner: {
			detail: hetznerOn
				? "Hetzner Cloud through Alchemy stacks"
				: "the local driver simulates servers",
			on: hetznerOn,
		},
		ovh: ovhHealth(config.ovh, ovh),
	};
}

function ovhHealth(
	settings: OvhSettings | null,
	ovh: OvhRuntime | null | undefined
): ProvidersHealth["ovh"] {
	if (ovh) {
		const regions = ovhLocationsFor(ovh.settings.endpoint).map(
			(location) => OVH_REGIONS[location].region
		);
		return {
			detail: `endpoint ${ovh.settings.endpoint}: ${regions.join(", ")}`,
			on: true,
		};
	}
	return {
		detail: settings
			? "OVH_* settings are set, but this build has no OVH API client and inbound filter"
			: "OVH_* settings are not set",
		on: false,
	};
}
