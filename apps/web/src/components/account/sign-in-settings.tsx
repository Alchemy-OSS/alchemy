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
import { authClient } from "@/lib/auth-client";
import { errorMessage, isUnsupportedRoute } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { useAccount } from "@/lib/use-billing";

import type { ChangeEmailInput } from "./email-section";
import type { ChangePasswordInput } from "./password-section";
import { SecuritySections } from "./security-sections";
import {
	emailChangeBlock,
	parseEmailChangeResult,
	toSecurityError,
} from "./security-settings";
import { SAMPLE_ACCOUNT } from "./skeleton-samples";

/** Under the account key, so every account change refreshes it. */
const OPTIONS_KEY = [...queryKeys.account, "security-options"] as const;

/** Only a skeleton sample: never shown. */
const SAMPLE = {
	options: { emailChange: true, hasPassword: true },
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
	const { error } = await authClient.$fetch(EMAIL_CHANGE_PATH, {
		body: input,
		method: "POST",
	});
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
 * Account → Security → Email and Password: what you sign in with. Both
 * changes ask for the current password, and both sections need to know
 * what this account and this deployment can change.
 */
export function SignInSettings() {
	const queryClient = useQueryClient();
	const account = useAccount();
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

	if (isUnsupportedRoute(options.error)) {
		return (
			<p className="text-muted-foreground text-sm">
				Changing your email or password needs a newer control plane. Ask your
				operator to update the API.
			</p>
		);
	}
	const loadError = account.error ?? options.error;
	if (loadError) {
		return (
			<p className="text-muted-foreground text-sm">
				Couldn't load your sign-in settings: {errorMessage(loadError)}
			</p>
		);
	}
	const data =
		account.data && options.data
			? { options: options.data, user: account.data.user }
			: undefined;
	return (
		<>
			{data ? <EmailChangeResultAlert currentEmail={data.user.email} /> : null}
			<SkeletonOf
				data={data}
				id="account-sign-in-settings"
				label="Loading your email and password settings"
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
							password={{
								hasPassword: value.options.hasPassword,
								onChangePassword: changePassword,
							}}
						/>
					</div>
				)}
			</SkeletonOf>
		</>
	);
}
