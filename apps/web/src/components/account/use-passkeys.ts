"use client";

import {
	PASSKEY_CONFIRM_PATH,
	PASSKEY_PATHS,
	PasskeyListSchema,
} from "@alchemy/shared/account-security";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";

import { authClient } from "@/lib/auth-client";
import { withConfirm } from "@/lib/confirm-identity";
import { isUnsupportedRoute } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

import { toPasskeyError } from "./passkey-errors";
import type { PasskeyItem } from "./passkeys-section";

/** Under the account key, so every account change refreshes it. */
const PASSKEYS_KEY = [...queryKeys.account, "passkeys"] as const;

const subscribe = () => () => undefined;
const hasPasskeys = () => window.PublicKeyCredential !== undefined;
/** Nearly every browser has them; the first paint assumes so. */
const onServer = () => true;

/** Whether this browser can use passkeys (it also needs https). */
export function usePasskeysSupported(): boolean {
	return useSyncExternalStore(subscribe, hasPasskeys, onServer);
}

async function fetchPasskeys(): Promise<PasskeyItem[]> {
	const { data, error } = await authClient.$fetch(PASSKEY_PATHS.list);
	if (error) {
		throw toPasskeyError(error);
	}
	return PasskeyListSchema.parse(data).sort((a, b) =>
		a.createdAt.localeCompare(b.createdAt)
	);
}

async function post(path: string, body: Record<string, string>): Promise<void> {
	const { error } = await withConfirm(() =>
		authClient.$fetch(path, { body, method: "POST" })
	);
	if (error) {
		throw toPasskeyError(error);
	}
}

/** The server takes the next change of this session after the password. */
async function confirm(password: string | null): Promise<void> {
	if (password !== null) {
		await post(PASSKEY_CONFIRM_PATH, { password });
	}
}

/** The account's passkeys and what can be done with them. */
export function usePasskeys() {
	const queryClient = useQueryClient();
	const list = useQuery({
		queryFn: fetchPasskeys,
		queryKey: PASSKEYS_KEY,
		retry: (count, error) => !isUnsupportedRoute(error) && count < 2,
	});
	const refresh = useCallback(
		() =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY }),
				queryClient.invalidateQueries({
					queryKey: queryKeys.accountStaffStatus,
				}),
			]),
		[queryClient]
	);
	const onAdd = useCallback(
		async (name: string, password: string | null) => {
			await confirm(password);
			const { error } = await withConfirm(() =>
				authClient.passkey.addPasskey({ name })
			);
			if (error) {
				throw toPasskeyError(error);
			}
			await refresh();
		},
		[refresh]
	);
	const onDelete = useCallback(
		async (id: string, password: string | null) => {
			await confirm(password);
			await post(PASSKEY_PATHS.delete, { id });
			await refresh();
		},
		[refresh]
	);
	const onRename = useCallback(
		async (id: string, name: string) => {
			await post(PASSKEY_PATHS.rename, { id, name });
			await refresh();
		},
		[refresh]
	);
	return { list, onAdd, onDelete, onRename };
}
