"use client";

import {
	EMAIL_CHANGE_PATH,
	EMAIL_CHANGE_RESULT_PARAM,
	SECURITY_OPTIONS_PATH,
	type SecurityOptionsDto,
	SecurityOptionsDtoSchema,
} from "@alchemy/shared/account-security";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { SkeletonOf } from "@/components/skullet";
import { firstLoadFailed } from "@/lib/account-load";
import { authClient } from "@/lib/auth-client";
import { withConfirm } from "@/lib/confirm-identity";
import { isUnsupportedRoute } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { useAccount } from "@/lib/use-billing";

import type { ChangeEmailInput } from "./email-section";
import { LoadFailure } from "./load-failure";
import type { PasskeyItem } from "./passkeys-section";
import type { ChangePasswordInput } from "./password-section";
import { SecuritySections } from "./security-sections";
import {
	emailChangeBlock,
	parseEmailChangeResult,
	toSecurityError,
} from "./security-settings";
import { SAMPLE_ACCOUNT } from "./skeleton-samples";
import { usePasskeys, usePasskeysSupported } from "./use-passkeys";

/** Under the account key, so every account change refreshes it. */
const OPTIONS_KEY = [...queryKeys.account, "security-options"] as const;

/** Only a skeleton sample: never shown. */
const SAMPLE = {
	options: { emailChange: true, hasPassword: true },
	passkeys: [] as PasskeyItem[] | null,
	user: SAMPLE_ACCOUNT.user,
};

async function fetchSecurityOptions(): Promise<SecurityOptionsDto> {
	const { data, error } = await authClient.$fetch(SECURITY_OPTIONS_PATH);
	if (error) {
		throw toSecurityError(error);
	}
	return SecurityOptionsDtoSchema.parse(data);
}

async function requestEmailChange(input: ChangeEmailInput): Promise<void> {
	const { error } = await withConfirm(() =>
		authClient.$fetch(EMAIL_CHANGE_PATH, { body: input, method: "POST" })
	);
	if (error) {
		throw toSecurityError(error);
	}
}

/** What happened to the email change whose link opened this page. */
function EmailChangeResultAlert({ currentEmail }: { currentEmail: string }) {
	const result = parseEmailChangeResult(
		useSearchParams().get(EMAIL_CHANGE_RESULT_PARAM)
	);
	if (!result) {
		return null;
	}
	if (result === "done") {
		return (
			<Alert role="status">
				<CircleCheck />
				<AlertTitle>Your email was changed</AlertTitle>
				<AlertDescription>
					<span>
						You now sign in with{" "}
						<span className="break-all text-foreground">{currentEmail}</span>.
					</span>
				</AlertDescription>
			</Alert>
		);
	}
	return (
		<Alert variant="destructive">
			<CircleX />
			<AlertTitle>That link didn't work</AlertTitle>
			<AlertDescription>
				Each link works once, for an hour. Asking for a newer link or changing
				your password turns it off. If your old address is still shown below,
				ask for a new link.
			</AlertDescription>
		</Alert>
	);
}

/**
 * Account → Security → Email, Password and Passkeys: what you sign in with.
 * Changes ask for the current password, and the sections need to know what
 * this account and this deployment can change.
 */
export function SignInSettings() {
	const queryClient = useQueryClient();
	const account = useAccount();
	const passkeys = usePasskeys();
	const passkeysSupported = usePasskeysSupported();
	const options = useQuery({
		queryFn: fetchSecurityOptions,
		queryKey: OPTIONS_KEY,
		retry: (count, error) => !isUnsupportedRoute(error) && count < 2,
	});

	const changePassword = useCallback(
		async (input: ChangePasswordInput) => {
			const { error } = await authClient.changePassword(input);
			if (error) {
				throw toSecurityError(error);
			}
			// Sessions, API keys and the SFTP password may be gone too.
			await queryClient.invalidateQueries({ queryKey: queryKeys.account });
		},
		[queryClient]
	);

	// What was loaded stays when a later read fails, and so does an open form.
	const failed = [account, options].filter((query) => firstLoadFailed(query));
	const { refetch: refetchAccount } = account;
	const { refetch: refetchOptions } = options;
	const onRetry = useCallback(() => {
		refetchAccount();
		refetchOptions();
	}, [refetchAccount, refetchOptions]);
	const { refetch: refetchPasskeys } = passkeys.list;
	const onRetryPasskeys = useCallback(() => {
		refetchPasskeys();
	}, [refetchPasskeys]);

	if (!options.data && isUnsupportedRoute(options.error)) {
		return (
			<p className="text-muted-foreground text-sm">
				Changing how you sign in needs a newer control plane. Ask your operator
				to update the API.
			</p>
		);
	}
	if (failed.length > 0) {
		return (
			<LoadFailure
				busy={failed.some((query) => query.isFetching)}
				error={failed[0]?.error}
				onRetry={onRetry}
				title="Couldn't load your sign-in settings"
			/>
		);
	}
	// A failed list costs only its own section, not email and password.
	const passkeyList =
		passkeys.list.data ?? (passkeys.list.error ? null : undefined);
	const data =
		account.data && options.data && passkeyList !== undefined
			? {
					options: options.data,
					passkeys: passkeyList,
					user: account.data.user,
				}
			: undefined;
	const passkeyError =
		passkeyList === null && !isUnsupportedRoute(passkeys.list.error)
			? passkeys.list.error
			: null;
	return (
		<>
			{data ? <EmailChangeResultAlert currentEmail={data.user.email} /> : null}
			<SkeletonOf
				data={data}
				id="account-sign-in-settings"
				label="Loading your sign-in settings"
				sample={SAMPLE}
			>
				{(value) => (
					<div className="grid grid-cols-1 gap-12">
						<SecuritySections
							email={{
								blocked: emailChangeBlock(value.options),
								currentEmail: value.user.email,
								emailVerified: value.user.emailVerified,
								onChangeEmail: requestEmailChange,
							}}
							passkeys={
								value.passkeys
									? {
											hasPassword: value.options.hasPassword,
											onAdd: passkeys.onAdd,
											onDelete: passkeys.onDelete,
											onRename: passkeys.onRename,
											passkeys: value.passkeys,
											supported: passkeysSupported,
										}
									: undefined
							}
							password={{
								hasPassword: value.options.hasPassword,
								onChangePassword: changePassword,
							}}
						/>
						{passkeyError ? (
							<LoadFailure
								busy={passkeys.list.isFetching}
								error={passkeyError}
								onRetry={onRetryPasskeys}
								title="Couldn't load your passkeys"
							/>
						) : null}
					</div>
				)}
			</SkeletonOf>
		</>
	);
}
