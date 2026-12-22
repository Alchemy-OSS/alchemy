import {
	RecoveryCodesDtoSchema,
	STEP_UP_PATHS,
	type StaffStatusDto,
	StaffStatusDtoSchema,
} from "@alchemy/shared/staff-sign-in";
import { startAuthentication } from "@simplewebauthn/browser";
import { useQuery } from "@tanstack/react-query";

import { ApiRequestError } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-form";
import { withConfirm } from "@/lib/confirm-identity";
import { queryKeys } from "@/lib/query-keys";

/** How an admin proves in a session that it is them (#119). */

type PasskeyRequest = Parameters<typeof startAuthentication>[0]["optionsJSON"];

interface AuthAnswer {
	data: unknown;
	error: {
		code?: string;
		details?: unknown;
		message?: string;
		status: number;
		statusText: string;
	} | null;
}

function toError(error: NonNullable<AuthAnswer["error"]>): ApiRequestError {
	return new ApiRequestError(
		error.status,
		error.code ?? "auth_error",
		authErrorMessage(error),
		error.details
	);
}

function send(path: string, body: Record<string, unknown>) {
	return authClient.$fetch(path, {
		body,
		method: "POST",
	}) as Promise<AuthAnswer>;
}

async function post(path: string, body: Record<string, unknown>) {
	const { data, error } = await send(path, body);
	if (error) {
		throw toError(error);
	}
	return data;
}

/** `action` null is the kind that then stays quiet for 30 minutes. */
function withAction(action: string | null, body: Record<string, unknown>) {
	return action === null ? body : { ...body, action };
}

export async function confirmWithPasskey(action: string | null): Promise<void> {
	const optionsJSON = (await post(
		STEP_UP_PATHS.passkeyOptions,
		{}
	)) as PasskeyRequest;
	const response = await startAuthentication({ optionsJSON }).catch(
		(cause: unknown) => {
			throw new ApiRequestError(
				400,
				"passkey_canceled",
				"No passkey was used. Try again when you're ready.",
				undefined,
				{ cause }
			);
		}
	);
	await post(STEP_UP_PATHS.passkeyVerify, withAction(action, { response }));
}

export async function confirmWithCode(
	kind: "recovery" | "totp",
	code: string,
	action: string | null
): Promise<void> {
	await post(STEP_UP_PATHS[kind], withAction(action, { code }));
}

/** A new set of recovery codes; the old ones stop working. */
export async function createRecoveryCodes(): Promise<string[]> {
	const { data, error } = await withConfirm(() =>
		send(STEP_UP_PATHS.recoveryCodes, {})
	);
	if (error) {
		throw toError(error);
	}
	return RecoveryCodesDtoSchema.parse(data).codes;
}

async function fetchStaffStatus(): Promise<StaffStatusDto> {
	const { data, error } = (await authClient.$fetch(
		STEP_UP_PATHS.status
	)) as AuthAnswer;
	if (error) {
		throw toError(error);
	}
	return StaffStatusDtoSchema.parse(data);
}

/** Where the signed-in admin stands: their methods, and this session. */
export function useStaffStatus(enabled = true) {
	return useQuery({
		enabled,
		queryFn: fetchStaffStatus,
		queryKey: queryKeys.accountStaffStatus,
	});
}
