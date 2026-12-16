import { z } from "zod";
import { AZURE_SIZE_SPECS } from "./azure-sizes";
import { GameIdSchema } from "./games";
import {
	AZURE_LOCATION_IDS,
	type LocationId,
	LocationIdSchema,
} from "./locations";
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

/**
 * Whether a complimentary server's ports take players: "closed" opens no
 * inbound port at all (game, extra and SFTP ports). The console, files and
 * mods keep working, because the server's agent dials out to Alchemy.
 */
export const ServerInboundSchema = z.enum(["open", "closed"]);
export type ServerInbound = z.infer<typeof ServerInboundSchema>;

/** `POST /api/admin/servers`. */
export const AdminCreateServerInputSchema = z.object({
	/** Required for games with an EULA (400 `eula_required` otherwise). */
	acceptEula: z.literal(true).optional(),
	gameId: GameIdSchema,
	/** "closed": created with no open port; `PATCH /api/servers/:id` opens it later. */
	inbound: ServerInboundSchema.default("open"),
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
	/** Absent: open, and never switched. */
	inbound: ServerInboundSchema.optional(),
	/**
	 * With `inbound`: whether the cloud's firewall has it already. False
	 * while the change waits or failed, so ports may still be open.
	 */
	inboundApplied: z.boolean().optional(),
	provider: AdminServerProviderSchema,
	region: z.string(),
	size: z.string(),
});
export type ComplimentaryServerDto = z.infer<
	typeof ComplimentaryServerDtoSchema
>;

/**
 * Whether a server is set to be closed to players. Its ports may still be
 * open: {@link inboundState} says what the firewall has.
 */
export function closedToPlayers(server: {
	complimentary?: { inbound?: ServerInbound } | null;
}): boolean {
	return server.complimentary?.inbound === "closed";
}

/** What players meet now: a change counts once the firewall has it. */
export type InboundState = "closed" | "closing" | "open" | "opening";

export function inboundState(server: {
	complimentary?: Pick<
		ComplimentaryServerDto,
		"inbound" | "inboundApplied"
	> | null;
}): InboundState {
	const { inbound, inboundApplied } = server.complimentary ?? {};
	if (!inbound) {
		return "open";
	}
	if (inbound === "closed") {
		return inboundApplied ? "closed" : "closing";
	}
	return inboundApplied ? "open" : "opening";
}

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

// biome-ignore lint/performance/noBarrelFile: the size table moved to `azure-sizes.ts` (plans use it); its importers keep this path.
export { AZURE_SIZE_SPECS } from "./azure-sizes";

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
	indonesiacentral: "Indonesia Central (Jakarta)",
	japaneast: "Japan East (Tokyo)",
	koreacentral: "Korea Central (Seoul)",
	malaysiawest: "Malaysia West (Kuala Lumpur)",
	northcentralus: "North Central US (Illinois)",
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

/**
 * Azure regions in the order customers and operators see them: the
 * regions customers can buy in ({@link AZURE_LOCATION_IDS}, Singapore
 * first) in that order, then any other region by name.
 */
export function sortAzureRegions<T>(
	items: readonly T[],
	regionOf: (item: T) => string
): T[] {
	const rank = (region: string) => {
		const index = (AZURE_LOCATION_IDS as readonly string[]).indexOf(region);
		return index === -1 ? AZURE_LOCATION_IDS.length : index;
	};
	return [...items].sort((a, b) => {
		const ra = regionOf(a);
		const rb = regionOf(b);
		return rank(ra) - rank(rb) || ra.localeCompare(rb);
	});
}

/** Hetzner location of the same area as an Azure region (for location-keyed views). */
const AZURE_REGION_AREAS: readonly [RegExp, LocationId][] = [
	[/^(eastus|(south|north)?centralus|canada|brazil)/, "ash"],
	[/^west(us|centralus)/, "hil"],
	[/^(northeurope|sweden|norway|finland)/, "hel1"],
	[/(europe|uk|germany|france|switzerland|poland|italy|spain)/, "fsn1"],
];

/**
 * The `location` a complimentary server stores: the Hetzner location
 * itself; for Azure the region itself when it is one of the customer
 * locations (`AZURE_LOCATION_IDS`), else the Hetzner location of the
 * same area (Singapore for Asia and anything unknown). The real region
 * is in `complimentary` either way.
 */
export function complimentaryLocation(
	provider: AdminServerProvider,
	region: string
): LocationId {
	if (provider === "hetzner") {
		return region as LocationId;
	}
	const own = LocationIdSchema.safeParse(region);
	if (own.success) {
		return own.data;
	}
	for (const [pattern, location] of AZURE_REGION_AREAS) {
		if (pattern.test(region)) {
			return location;
		}
	}
	return "sin";
}

/**
 * Where a server runs. A complimentary server's own region decides: what
 * older ones stored as `location` can name another part of the world.
 */
export function serverLocation(server: {
	complimentary?: { provider: AdminServerProvider; region: string } | null;
	location: LocationId;
}): LocationId {
	const { complimentary } = server;
	return complimentary
		? complimentaryLocation(complimentary.provider, complimentary.region)
		: server.location;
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

/** How `statusMessage` starts after a failed DNS, firewall or ports job. */
export const NETWORK_UPDATE_FAILED = "Network update failed";

/** Whether the server's last network job failed (it may be tried again). */
export function networkUpdateFailed(dto: {
	statusMessage?: string | null;
}): boolean {
	return dto.statusMessage?.startsWith(NETWORK_UPDATE_FAILED) ?? false;
}

/** The public part of a server's stored `complimentary` record. */
export function complimentaryDto(
	stored:
		| (Pick<
				ComplimentaryServerDto,
				"inbound" | "provider" | "region" | "size"
		  > & { appliedInbound?: ServerInbound | null })
		| null
		| undefined
): ComplimentaryServerDto | null {
	if (!stored) {
		return null;
	}
	const { appliedInbound, inbound, provider, region, size } = stored;
	const applied = inbound ? { inboundApplied: appliedInbound === inbound } : {};
	return { inbound, ...applied, provider, region, size };
}
