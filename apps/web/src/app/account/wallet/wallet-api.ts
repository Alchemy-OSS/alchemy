import {
	WALLET_REFRESH_AFTER_MS,
	type WalletChargesResponse,
	type WalletDto,
} from "@alchemy/shared/credits";
import { useQuery } from "@tanstack/react-query";

import { request } from "@/lib/api-request";

/** Charges the page lists, newest first. */
export const WALLET_CHARGES_SHOWN = 20;

export const walletQueryKeys = {
	charges: ["account", "wallet", "charges"] as const,
	wallet: ["account", "wallet"] as const,
};

/** `GET /api/wallet` and `GET /api/wallet/charges` (session, or a key with billing). */
export const walletApi = {
	charges: (limit: number = WALLET_CHARGES_SHOWN) =>
		request<WalletChargesResponse>("GET", `/wallet/charges?limit=${limit}`),
	wallet: () => request<WalletDto>("GET", "/wallet"),
};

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
