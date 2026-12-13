import { z } from "zod";

import { GameIdSchema } from "./games";
import type { LocationId } from "./locations";
import type { Plan } from "./plans";
import { SELLABLE_PLAN_LIST } from "./plans";

/**
 * Complimentary servers: an operator (`ADMIN_EMAILS`) creates a game
 * server on a cloud and size of their choice, outside checkout, billing
 * and plan limits (`POST /api/admin/servers`). The server is stored with
 * `billing.mode` "free" and a `complimentary` record (who, where, what
 * size); it is listed, stopped and deleted like any other server of its
 * owner. Azure servers run on the Azure credit subscription
 * (`AZURE_*`), Hetzner servers on `ADMIN_HETZNER_TOKEN`'s project.
 */

export const ADMIN_SERVER_PROVIDERS = ["azure", "hetzner"] as const;
export const AdminServerProviderSchema = z.enum(ADMIN_SERVER_PROVIDERS);
export type AdminServerProvider = z.infer<typeof AdminServerProviderSchema>;

export const ADMIN_SERVER_PROVIDER_LABELS: Record<AdminServerProvider, string> =
	{
		azure: "Azure",
		hetzner: "Hetzner",
	};

/** A cloud region or location name (`southeastasia`, `hel1`). */
const REGION = /^[a-z][a-z0-9-]{1,30}$/;
/** A size name (`Standard_B2als_v2`, `cpx22`). */
const SIZE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/;

export const AdminServerSizeSchema = z.object({
	id: z.string(),
	/** Memory of the VM, MB. */
	memoryMb: z.number().int().positive(),
	/** The plan whose memory split the server gets (largest that fits the VM). */
	planId: z.string(),
	vcpu: z.number().int().positive(),
});
export type AdminServerSize = z.infer<typeof AdminServerSizeSchema>;

export const AdminServerRegionSchema = z.object({
	id: z.string(),
	label: z.string(),
	/** Sizes this region sells now (ids of the provider's `sizes`). */
	sizes: z.array(z.string()),
});
export type AdminServerRegion = z.infer<typeof AdminServerRegionSchema>;

export const AdminServerProviderOptionsSchema = z.object({
	id: AdminServerProviderSchema,
	label: z.string(),
	regions: z.array(AdminServerRegionSchema),
	sizes: z.array(AdminServerSizeSchema),
});
export type AdminServerProviderOptions = z.infer<
	typeof AdminServerProviderOptionsSchema
>;

/** `GET /api/admin/servers/options`: the configured providers only. */
export const AdminServerOptionsSchema = z.object({
	providers: z.array(AdminServerProviderOptionsSchema),
});
export type AdminServerOptions = z.infer<typeof AdminServerOptionsSchema>;

/** `POST /api/admin/servers`. */
export const AdminCreateServerInputSchema = z.object({
	/** Required for games with an EULA (400 `eula_required` otherwise). */
	acceptEula: z.literal(true).optional(),
	gameId: GameIdSchema,
	name: z.string().trim().min(2).max(48),
	provider: AdminServerProviderSchema,
	region: z.string().regex(REGION),
	size: z.string().regex(SIZE),
	variables: z.record(z.string(), z.string()).default({}),
});
export type AdminCreateServerInput = z.infer<
	typeof AdminCreateServerInputSchema
>;

/** What a server's DTO says about its complimentary placement. */
export const ComplimentaryServerDtoSchema = z.object({
	provider: AdminServerProviderSchema,
	region: z.string(),
	size: z.string(),
});
export type ComplimentaryServerDto = z.infer<
	typeof ComplimentaryServerDtoSchema
>;

/**
 * The plan a VM of `memoryMb` runs as: the largest sellable plan whose
 * memory fits the VM (the agent splits the plan's memory between the game
 * and the system). Null: smaller than every plan.
 */
export function planForMemoryMb(memoryMb: number): Plan | null {
	let best: Plan | null = null;
	for (const plan of SELLABLE_PLAN_LIST) {
		if (plan.memoryMb <= memoryMb && (!best || plan.memoryMb > best.memoryMb)) {
			best = plan;
		}
	}
	return best;
}

/** vCPU and memory of the Azure sizes an operator may allow (B-series, x64). */
export const AZURE_SIZE_SPECS: Readonly<
	Record<string, { memoryMb: number; vcpu: number }>
> = {
	Standard_B2als_v2: { memoryMb: 4096, vcpu: 2 },
	Standard_B2as_v2: { memoryMb: 8192, vcpu: 2 },
	Standard_B2ms: { memoryMb: 8192, vcpu: 2 },
	Standard_B2s: { memoryMb: 4096, vcpu: 2 },
	Standard_B4als_v2: { memoryMb: 8192, vcpu: 4 },
	Standard_B4as_v2: { memoryMb: 16_384, vcpu: 4 },
	Standard_B4ms: { memoryMb: 16_384, vcpu: 4 },
	Standard_B8als_v2: { memoryMb: 16_384, vcpu: 8 },
	Standard_B8as_v2: { memoryMb: 32_768, vcpu: 8 },
	Standard_B8ms: { memoryMb: 32_768, vcpu: 8 },
};

/**
 * vCPUs of a complimentary server's VM: the stored count, else the Azure
 * size's spec. Null when unknown (an older Hetzner server).
 */
export function complimentaryVcpu(complimentary: {
	provider: AdminServerProvider;
	size: string;
	vcpu?: number;
}): number | null {
	if (complimentary.vcpu && complimentary.vcpu > 0) {
		return complimentary.vcpu;
	}
	return complimentary.provider === "azure"
		? (AZURE_SIZE_SPECS[complimentary.size]?.vcpu ?? null)
		: null;
}

/** Display names of Azure regions (the API name otherwise). */
const AZURE_REGION_LABELS: Readonly<Record<string, string>> = {
	australiaeast: "Australia East (Sydney)",
	centralindia: "Central India (Pune)",
	eastasia: "East Asia (Hong Kong)",
	eastus: "East US (Virginia)",
	eastus2: "East US 2 (Virginia)",
	germanywestcentral: "Germany West Central (Frankfurt)",
	japaneast: "Japan East (Tokyo)",
	koreacentral: "Korea Central (Seoul)",
	northeurope: "North Europe (Ireland)",
	southeastasia: "Southeast Asia (Singapore)",
	swedencentral: "Sweden Central (Gävle)",
	uksouth: "UK South (London)",
	westeurope: "West Europe (Netherlands)",
	westus2: "West US 2 (Washington)",
	westus3: "West US 3 (Arizona)",
};

export const azureRegionLabel = (region: string): string =>
	AZURE_REGION_LABELS[region] ?? region;

/** Hetzner location of the same area as an Azure region (for location-keyed views). */
const AZURE_REGION_AREAS: readonly [RegExp, LocationId][] = [
	[/^(east|central|southcentral|northcentral|canada|brazil)/, "ash"],
	[/^west(us|central)/, "hil"],
	[/^(northeurope|sweden|norway|finland)/, "hel1"],
	[/(europe|uk|germany|france|switzerland|poland|italy|spain)/, "fsn1"],
];

/**
 * The `location` a complimentary server stores: the Hetzner location
 * itself, or for Azure the Hetzner location of the same area (Singapore
 * for Asia and anything unknown). The real region is in `complimentary`.
 */
export function complimentaryLocation(
	provider: AdminServerProvider,
	region: string
): LocationId {
	if (provider === "hetzner") {
		return region as LocationId;
	}
	for (const [pattern, location] of AZURE_REGION_AREAS) {
		if (pattern.test(region)) {
			return location;
		}
	}
	return "sin";
}

/** Label of a complimentary server's place: "Azure · Southeast Asia (Singapore)". */
export function complimentaryPlaceLabel(
	value: ComplimentaryServerDto,
	hetznerLabel: (location: string) => string
): string {
	const region =
		value.provider === "azure"
			? azureRegionLabel(value.region)
			: hetznerLabel(value.region);
	return `${ADMIN_SERVER_PROVIDER_LABELS[value.provider]} · ${region}`;
}
