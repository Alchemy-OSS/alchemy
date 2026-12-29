import {
	WALLET_REFRESH_AFTER_MS,
	type WalletChargesResponse,
	type WalletDto,
} from "@alchemy/shared/credits";
import type {
	AutoTopUpDto,
	AutoTopUpInput,
	CreditCheckoutInput,
	CreditCheckoutResponse,
	CreditPacksResponse,
} from "@alchemy/shared/credits-top-up";
import { useQuery } from "@tanstack/react-query";

import { request } from "@/lib/api-request";

/** Charges the page lists, newest first. */
export const WALLET_CHARGES_SHOWN = 20;

export const walletQueryKeys = {
	autoTopUp: ["account", "wallet", "auto-top-up"] as const,
	charges: ["account", "wallet", "charges"] as const,
	packs: ["account", "wallet", "packs"] as const,
	wallet: ["account", "wallet"] as const,
};

/** The `/api/wallet*` routes: balance, charges, credit packs and auto top-up. */
export const walletApi = {
	autoTopUp: () => request<AutoTopUpDto>("GET", "/wallet/auto-top-up"),
	charges: (limit: number = WALLET_CHARGES_SHOWN) =>
		request<WalletChargesResponse>("GET", `/wallet/charges?limit=${limit}`),
	checkout: (input: CreditCheckoutInput) =>
		request<CreditCheckoutResponse>("POST", "/wallet/checkout", input),
	packs: () => request<CreditPacksResponse>("GET", "/wallet/packs"),
	saveAutoTopUp: (input: AutoTopUpInput) =>
		request<AutoTopUpDto>("PUT", "/wallet/auto-top-up", input),
	wallet: () => request<WalletDto>("GET", "/wallet"),
};

/** The credit packs on sale here; empty when none can be bought. */
export function useCreditPacks() {
	return useQuery({
		queryFn: walletApi.packs,
		queryKey: walletQueryKeys.packs,
	});
}

/** The account's auto top-up settings. */
export function useAutoTopUp() {
	return useQuery({
		queryFn: walletApi.autoTopUp,
		queryKey: walletQueryKeys.autoTopUp,
	});
}

/** The wallet; refreshed every minute while the page is open (the API reads Polar at most that often). */
export function useWallet() {
	return useQuery({
		queryFn: walletApi.wallet,
		queryKey: walletQueryKeys.wallet,
		refetchInterval: WALLET_REFRESH_AFTER_MS,
	});
}

/** The latest charges of the wallet. */
export function useWalletCharges() {
	return useQuery({
		queryFn: () => walletApi.charges(),
		queryKey: walletQueryKeys.charges,
		refetchInterval: WALLET_REFRESH_AFTER_MS,
	});
}
