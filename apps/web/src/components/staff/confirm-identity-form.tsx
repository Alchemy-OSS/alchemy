"use client";

import type { StaffMethods } from "@alchemy/shared/staff-sign-in";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { DialogField, describedBy } from "@/components/account/dialog-field";
import { useAsyncAction } from "@/components/account/use-async-action";
import { usePasskeysSupported } from "@/components/account/use-passkeys";
import { parseTwoFactorCode } from "@/lib/account-security";
import { queryKeys } from "@/lib/query-keys";
import { confirmWithCode, confirmWithPasskey } from "@/lib/step-up";

type Way = "passkey" | "recovery" | "totp";

const SWITCH_LABEL: Record<Way, string> = {
	passkey: "Use a passkey",
	recovery: "Use a recovery code",
	totp: "Use your authenticator app",
};

function WayButton({
	disabled,
	onPick,
	way,
}: {
	disabled: boolean;
	onPick: (way: Way) => void;
	way: Way;
}) {
	const pick = useCallback(() => onPick(way), [onPick, way]);
	return (
		<Button
			className="h-auto px-0"
			disabled={disabled}
			onClick={pick}
			size="sm"
			type="button"
			variant="link"
		>
			{SWITCH_LABEL[way]}
		</Button>
	);
}

/**
 * Prove in this session that it is you: a passkey, a code of the
 * authenticator app, or a recovery code. In the confirm dialog, and on the
 * closed admin area.
 */
export function ConfirmIdentityForm({
	action,
	methods,
	onCancel,
	onConfirmed,
}: {
	/** An always-ask action, or null for the kind that lasts 30 minutes. */
	action: string | null;
	methods: StaffMethods;
	onCancel?: () => void;
	onConfirmed: () => void;
}) {
	const id = useId();
	const queryClient = useQueryClient();
	const supported = usePasskeysSupported();
	const [picked, setPicked] = useState<Way | null>(null);
	const [code, setCode] = useState("");
	const { error, pending, reset, run, setError } = useAsyncAction();

	const ways: Way[] = [];
	if (methods.passkey && supported) {
		ways.push("passkey");
	}
	if (methods.authenticator) {
		ways.push("totp");
	}
	ways.push("recovery");
	const way = picked && ways.includes(picked) ? picked : ways[0];

	const pick = useCallback(
		(next: Way) => {
			setPicked(next);
			setCode("");
			reset();
		},
		[reset]
	);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setCode(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			// Portals bubble through React: never submit a form around this one.
			event.stopPropagation();
			let confirm = () => confirmWithPasskey(action);
			if (way !== "passkey") {
				const kind = way === "totp" ? "totp" : "recovery";
				const parsed = parseTwoFactorCode(
					kind === "totp" ? "totp" : "backup",
					code
				);
				if (!parsed.ok) {
					setError(
						kind === "totp" ? parsed.error : "Enter one of your recovery codes"
					);
					return;
				}
				confirm = () => confirmWithCode(kind, parsed.code, action);
			}
			if (await run(confirm)) {
				queryClient.invalidateQueries({
					queryKey: queryKeys.accountStaffStatus,
				});
				onConfirmed();
			}
		},
		[action, code, onConfirmed, queryClient, run, setError, way]
	);

	return (
		<form className="grid gap-4" noValidate onSubmit={onSubmit}>
			{way === "passkey" ? (
				<div className="grid gap-2">
					<p className="text-muted-foreground text-sm">
						Your browser asks for your fingerprint, face, PIN or security key.
					</p>
					{error ? (
						<p className="text-destructive text-xs" role="alert">
							{error}
						</p>
					) : null}
				</div>
			) : (
				<DialogField
					error={error}
					hint={
						way === "totp"
							? "The 6-digit code your authenticator app shows now."
							: "One of the codes you saved. Each works once."
					}
					id={id}
					label={way === "totp" ? "Authentication code" : "Recovery code"}
				>
					<Input
						aria-describedby={describedBy(id, error, true)}
						aria-invalid={error ? true : undefined}
						autoComplete={way === "totp" ? "one-time-code" : "off"}
						autoFocus
						id={id}
						inputMode={way === "totp" ? "numeric" : "text"}
						key={way}
						onChange={onChange}
						spellCheck={false}
						value={code}
					/>
				</DialogField>
			)}
			<div className="flex flex-wrap gap-x-4 gap-y-1">
				{ways
					.filter((other) => other !== way)
					.map((other) => (
						<WayButton
							disabled={pending}
							key={other}
							onPick={pick}
							way={other}
						/>
					))}
			</div>
			<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
				{onCancel ? (
					<Button onClick={onCancel} type="button" variant="ghost">
						Cancel
					</Button>
				) : null}
				<Button disabled={pending} type="submit">
					{pending ? <Loader2 className="animate-spin" /> : null}
					{!pending && way === "passkey" ? <KeyRound /> : null}
					{way === "passkey" ? "Use a passkey" : "Confirm"}
				</Button>
			</div>
		</form>
	);
}
