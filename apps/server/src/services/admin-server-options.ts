import { serverTypeInStock } from "@alchemy/infra/server-types";
import {
	ADMIN_SERVER_PROVIDER_LABELS,
	type AdminServerOptions,
	type AdminServerProvider,
	type AdminServerProviderOptions,
	type AdminServerSize,
	AZURE_SIZE_SPECS,
	azureRegionLabel,
	complimentaryLocation,
	planForMemoryMb,
	sortAzureRegions,
} from "@alchemy/shared/admin-servers";
import {
	AVAILABILITY_CACHE_MS,
	type HetznerServerTypesResponse,
	HetznerServerTypesResponseSchema,
} from "@alchemy/shared/availability";
import { LOCATIONS, type LocationId } from "@alchemy/shared/locations";
import { getPlan, type Plan } from "@alchemy/shared/plans";
import { z } from "zod";

import { badRequest } from "../lib/errors";
import type { HetznerReader } from "../lib/hetzner-api";
import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("admin-server-options");

/** What `/server_types` says about a type's size (cores, memory in GB). */
const HetznerTypeSizeSchema = z.object({
	cores: z.number().int().positive(),
	memory: z.number().positive(),
});
type HetznerTypes = HetznerServerTypesResponse;

export interface AdminServerCatalogOptions {
	/** Azure regions (`AZURE_REGIONS`); null: no Azure for complimentary servers. */
	azure: { regions: ReadonlyMap<string, string> } | null;
	azureSizes: readonly string[];
	/** Hetzner locations and types; null: no Hetzner for complimentary servers. */
	hetzner: {
		locations: readonly string[];
		serverTypes: readonly string[];
	} | null;
	/** Reads `/server_types` of the complimentary servers' project. */
	hetznerReader: HetznerReader | null;
	now?: () => number;
}

/** A validated placement of a complimentary server. */
export interface AdminServerChoice {
	location: LocationId;
	plan: Plan;
	provider: AdminServerProvider;
	region: string;
	size: AdminServerSize;
}

const sizeOf = (
	id: string,
	memoryMb: number,
	vcpu: number
): AdminServerSize | null => {
	const plan = planForMemoryMb(memoryMb);
	return plan ? { id, memoryMb, planId: plan.id, vcpu } : null;
};

/**
 * The providers, regions and sizes an operator may create a complimentary
 * server in (`GET /api/admin/servers/options`), and the check of a create
 * against them. Only configured providers are listed; Hetzner's types and
 * stock are read live (`/server_types`, cached like plan availability).
 */
export class AdminServerCatalog {
	private readonly options: AdminServerCatalogOptions;
	private readonly now: () => number;
	private cache: { at: number; types: HetznerTypes } | null = null;
	private inflight: Promise<HetznerTypes | null> | null = null;

	constructor(options: AdminServerCatalogOptions) {
		this.options = options;
		this.now = options.now ?? Date.now;
	}

	/** Whether any provider is configured (the create flow is offered at all). */
	get configured(): boolean {
		return Boolean(
			this.options.azure || (this.options.hetzner && this.options.hetznerReader)
		);
	}

	async list(): Promise<AdminServerOptions> {
		const providers: AdminServerProviderOptions[] = [];
		const azure = this.azureOptions();
		if (azure) {
			providers.push(azure);
		}
		const hetzner = await this.hetznerOptions();
		if (hetzner) {
			providers.push(hetzner);
		}
		return { providers };
	}

	/** 400 unless `provider`, `region` and `size` are offered right now. */
	async choose(input: {
		provider: AdminServerProvider;
		region: string;
		size: string;
	}): Promise<AdminServerChoice> {
		const label = ADMIN_SERVER_PROVIDER_LABELS[input.provider];
		const offered =
			input.provider === "azure"
				? this.azureOptions()
				: await this.hetznerOptions();
		if (!offered) {
			throw badRequest(`${label} is not set up for complimentary servers`);
		}
		const region = offered.regions.find((item) => item.id === input.region);
		if (!region) {
			throw badRequest(`${label} has no region "${input.region}" here`);
		}
		const size = offered.sizes.find((item) => item.id === input.size);
		if (!(size && region.sizes.includes(size.id))) {
			throw badRequest(
				`${label} does not offer ${input.size} in ${region.label}`
			);
		}
		const plan = getPlan(size.planId);
		if (!plan) {
			throw badRequest(`No plan fits ${input.size}`);
		}
		return {
			location: complimentaryLocation(input.provider, region.id),
			plan,
			provider: input.provider,
			region: region.id,
			size,
		};
	}

	private azureOptions(): AdminServerProviderOptions | null {
		const { azure, azureSizes } = this.options;
		if (!azure) {
			return null;
		}
		const sizes = azureSizes.flatMap((id) => {
			const spec = AZURE_SIZE_SPECS[id];
			const size = spec ? sizeOf(id, spec.memoryMb, spec.vcpu) : null;
			return size ? [size] : [];
		});
		if (sizes.length === 0) {
			return null;
		}
		const ids = sizes.map((size) => size.id);
		return {
			id: "azure",
			label: ADMIN_SERVER_PROVIDER_LABELS.azure,
			regions: sortAzureRegions([...azure.regions.keys()], (id) => id).map(
				(region) => ({
					id: region,
					label: azureRegionLabel(region),
					sizes: ids,
				})
			),
			sizes,
		};
	}

	private async hetznerOptions(): Promise<AdminServerProviderOptions | null> {
		const { hetzner } = this.options;
		if (!hetzner) {
			return null;
		}
		const types = await this.hetznerTypes();
		if (!types) {
			return null;
		}
		const now = new Date(this.now());
		const sizes = hetzner.serverTypes.flatMap((name) => {
			const entry = types.server_types.find((item) => item.name === name);
			const spec = HetznerTypeSizeSchema.safeParse(entry);
			if (!(entry && spec.success) || entry.architecture !== "x86") {
				return [];
			}
			const { cores, memory } = spec.data;
			const size = sizeOf(name, Math.round(memory * 1024), cores);
			return size ? [size] : [];
		});
		const regions = hetzner.locations.flatMap((location) => {
			const info = LOCATIONS[location as LocationId];
			const inStock = sizes
				.filter((size) => serverTypeInStock(types, size.id, location, now))
				.map((size) => size.id);
			return info && inStock.length > 0
				? [
						{
							id: location,
							label: `${info.city}, ${info.country}`,
							sizes: inStock,
						},
					]
				: [];
		});
		if (regions.length === 0) {
			return null;
		}
		const used = new Set(regions.flatMap((region) => region.sizes));
		return {
			id: "hetzner",
			label: ADMIN_SERVER_PROVIDER_LABELS.hetzner,
			regions,
			sizes: sizes.filter((size) => used.has(size.id)),
		};
	}

	/** `/server_types`, cached; the last good read when Hetzner fails. */
	private hetznerTypes(): Promise<HetznerTypes | null> {
		const { cache } = this;
		if (cache && this.now() - cache.at < AVAILABILITY_CACHE_MS) {
			return Promise.resolve(cache.types);
		}
		this.inflight ??= this.readTypes().finally(() => {
			this.inflight = null;
		});
		return this.inflight;
	}

	private async readTypes(): Promise<HetznerTypes | null> {
		const reader = this.options.hetznerReader;
		if (!reader) {
			return null;
		}
		try {
			const types = HetznerServerTypesResponseSchema.parse({
				server_types: await reader.list("/server_types", "server_types"),
			});
			this.cache = { at: this.now(), types };
			return types;
		} catch (error) {
			log.warn("server types read failed", { error: errorMessage(error) });
			return this.cache?.types ?? null;
		}
	}
}
