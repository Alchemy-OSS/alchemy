import {
	ADMIN_SERVER_PROVIDER_LABELS,
	type AdminServerOptions,
	type AdminServerProviderOptions,
	type AdminServerSize,
	type ComplimentaryServerDto,
	complimentaryPlaceLabel,
	type InboundState,
	inboundState,
} from "@alchemy/shared/admin-servers";
import type { GameDefinition } from "@alchemy/shared/games";
import {
	gameMemoryMb,
	getPlan,
	LOCATIONS,
	type LocationId,
	planSupportsGame,
} from "@alchemy/shared/plans";
import { staffAreaOpen } from "@alchemy/shared/staff-sign-in";
import { useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { formatMemory } from "./format";
import { queryKeys } from "./query-keys";
import { useStaffStatus } from "./step-up";
import { useAccount } from "./use-billing";

/**
 * Complimentary servers (`/admin/servers`): an operator picks a cloud, a
 * region and a size the API offers, then a game; the server is created
 * without checkout and never billed. Pure helpers here, the form in
 * `components/admin/complimentary-server-view.tsx`.
 */

/** What the operator has chosen so far. */
export interface ComplimentaryDraft {
	acceptEula: boolean;
	/** Create it with every player port closed. */
	closed: boolean;
	gameId: string | null;
	name: string;
	provider: AdminServerProviderOptions["id"] | null;
	region: string | null;
	size: string | null;
	variables: Record<string, string>;
}

export const EMPTY_COMPLIMENTARY_DRAFT: ComplimentaryDraft = {
	acceptEula: false,
	closed: false,
	gameId: null,
	name: "",
	provider: null,
	region: null,
	size: null,
	variables: {},
};

/** The chosen provider's options, or null. */
export function providerOf(
	options: AdminServerOptions | undefined,
	id: string | null
): AdminServerProviderOptions | null {
	return options?.providers.find((provider) => provider.id === id) ?? null;
}

/** The sizes a region offers, in the provider's order. */
export function regionSizes(
	provider: AdminServerProviderOptions | null,
	regionId: string | null
): AdminServerSize[] {
	const region = provider?.regions.find((r) => r.id === regionId);
	if (!(provider && region)) {
		return [];
	}
	return provider.sizes.filter((size) => region.sizes.includes(size.id));
}

/** "2 vCPU · 4 GB". */
export function sizeSpecText(size: AdminServerSize): string {
	return `${size.vcpu} vCPU · ${formatMemory(size.memoryMb)}`;
}

/** "Runs as Spark: 3 GB for the game". */
export function sizePlanText(size: AdminServerSize): string {
	const plan = getPlan(size.planId);
	if (!plan) {
		return size.planId;
	}
	return `Runs as ${plan.name.split(" ")[0]}: ${formatMemory(gameMemoryMb(plan))} for the game`;
}

/** Why a size cannot run a game, or null when it can. */
export function sizeUnfitReason(
	size: AdminServerSize,
	game: GameDefinition | undefined
): string | null {
	const plan = getPlan(size.planId);
	if (!(game && plan) || planSupportsGame(plan, game)) {
		return null;
	}
	return `Too small for ${game.shortName}`;
}

/** "3 regions · 4 sizes". */
export function providerSummary(provider: AdminServerProviderOptions): string {
	const regions = provider.regions.length;
	const sizes = provider.sizes.length;
	return `${regions} ${regions === 1 ? "region" : "regions"} · ${sizes} ${sizes === 1 ? "size" : "sizes"}`;
}

/** The draft after picking a provider: its first region when it has one. */
export function withProvider(
	draft: ComplimentaryDraft,
	provider: AdminServerProviderOptions
): ComplimentaryDraft {
	if (draft.provider === provider.id) {
		return draft;
	}
	const region = provider.regions.length === 1 ? provider.regions[0] : null;
	return {
		...draft,
		provider: provider.id,
		region: region?.id ?? null,
		size: null,
	};
}

/** The draft after picking a region: the size stays when the region has it. */
export function withRegion(
	draft: ComplimentaryDraft,
	provider: AdminServerProviderOptions | null,
	regionId: string
): ComplimentaryDraft {
	const keeps = regionSizes(provider, regionId).some(
		(size) => size.id === draft.size
	);
	return { ...draft, region: regionId, size: keeps ? draft.size : null };
}

/** Field errors of a draft; empty when it can be sent. */
export function complimentaryDraftErrors(
	draft: ComplimentaryDraft,
	game: GameDefinition | undefined
): Record<string, string> {
	const errors: Record<string, string> = {};
	if (!draft.provider) {
		errors.provider = "Pick a cloud";
	}
	if (!draft.region) {
		errors.region = "Pick a region";
	}
	if (!draft.size) {
		errors.size = "Pick a size";
	}
	if (!game) {
		errors.gameId = "Pick a game";
	}
	const name = draft.name.trim();
	if (name.length < 2 || name.length > 48) {
		errors.name = "2–48 characters";
	}
	if (game?.eula && !draft.acceptEula) {
		errors.acceptEula = "Accept the license agreement to continue";
	}
	return errors;
}

/** The hetzner location label the badge uses ("Helsinki, FI"). */
function hetznerLabel(location: string): string {
	const info = LOCATIONS[location as LocationId];
	return info ? `${info.city}, ${info.country}` : location;
}

/** "Azure · Southeast Asia (Singapore)" of a complimentary server. */
export function complimentaryPlace(value: ComplimentaryServerDto): string {
	return complimentaryPlaceLabel(value, hetznerLabel);
}

const INBOUND_BADGE: Record<InboundState, string> = {
	closed: " · Closed to players",
	closing: " · Closing to players",
	open: "",
	opening: "",
};

/** "Complimentary · Azure", and "· Closed to players": the server list's badge. */
export function complimentaryBadgeText(value: ComplimentaryServerDto): string {
	const inbound = INBOUND_BADGE[inboundState({ complimentary: value })];
	return `Complimentary · ${ADMIN_SERVER_PROVIDER_LABELS[value.provider]}${inbound}`;
}

/**
 * Operators' complimentary server options. Never asked for anyone else (the
 * route answers 403), nor before the operator's second step (#119);
 * `offered` is true once a cloud is set up for them.
 */
export function useComplimentaryOptions() {
	const account = useAccount();
	const isAdmin = account.data?.isAdmin === true;
	const status = useStaffStatus(isAdmin);
	// Without an answer the request itself tells what is wrong.
	const mayAsk = status.data ? staffAreaOpen(status.data) : status.isError;
	const query = useQuery({
		enabled: isAdmin && mayAsk,
		queryFn: () => api.admin.serverOptions(),
		queryKey: queryKeys.adminServerOptions,
		staleTime: 60_000,
	});
	return {
		...query,
		/** The account is not known yet: nothing to decide on. */
		accountPending: account.isPending,
		isAdmin,
		loading: account.isPending || (isAdmin && query.isPending),
		offered: isAdmin && (query.data?.providers.length ?? 0) > 0,
	};
}
