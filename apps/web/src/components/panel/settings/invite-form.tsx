"use client";

import type {
	CreateInviteResponse,
	GrantablePermission,
} from "@alchemy/shared/permissions";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPlus } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { Ago } from "@/components/ago-time";
import { CopyButton } from "@/components/copy-button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { INVITE_PRESETS, limitToGrantable } from "@/lib/panel/access";
import { memberMutation } from "@/lib/panel/member-mutation";
import {
	type CreatedInvite,
	inviteCreatedText,
	isValidInviteEmail,
} from "@/lib/panel/settings-members";

import { usePanel } from "../panel-context";
import { PermissionPicker } from "./permission-picker";

const DEFAULT_PERMISSIONS: GrantablePermission[] = [
	...(INVITE_PRESETS[0]?.permissions ?? ["console.read"]),
];

export function InviteForm({
	disabled,
	grantable,
	onCreated,
}: {
	disabled: boolean;
	grantable: readonly GrantablePermission[];
	onCreated: (created: CreatedInvite) => void;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const emailId = useId();
	const [email, setEmail] = useState("");
	const [picked, setPicked] =
		useState<GrantablePermission[]>(DEFAULT_PERMISSIONS);
	// Never asks for more than the caller may give: that invite is refused.
	const permissions = limitToGrantable(picked, grantable);
	const trimmed = email.trim().toLowerCase();
	const valid = isValidInviteEmail(trimmed) && permissions.length > 0;
	const mutation = useMutation(
		memberMutation(queryClient, server.id, {
			mutationFn: () =>
				api.members.invite(server.id, { email: trimmed, permissions }),
			onError: (error) => toast.error(`Invite failed: ${errorMessage(error)}`),
			onSuccess: (result) => {
				toast.success(inviteCreatedText(result));
				setEmail("");
				setPicked(DEFAULT_PERMISSIONS);
				onCreated({ at: Date.now(), result });
			},
		})
	);
	const onEmail = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setEmail(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (valid && !mutation.isPending) {
				mutation.mutate();
			}
		},
		[mutation, valid]
	);
	return (
		<form className="grid gap-4" onSubmit={onSubmit}>
			<div className="grid max-w-md gap-1.5">
				<Label htmlFor={emailId}>Invite by email</Label>
				<Input
					autoComplete="off"
					disabled={disabled}
					id={emailId}
					inputMode="email"
					maxLength={254}
					onChange={onEmail}
					placeholder="friend@example.com"
					type="email"
					value={email}
				/>
			</div>
			<PermissionPicker
				disabled={disabled || mutation.isPending}
				grantable={grantable}
				onChange={setPicked}
				value={permissions}
			/>
			<div className="flex justify-end">
				<Button
					disabled={disabled || !valid || mutation.isPending}
					type="submit"
				>
					{mutation.isPending ? (
						<Loader2 className="animate-spin" />
					) : (
						<UserPlus />
					)}
					Send invite
				</Button>
			</div>
		</form>
	);
}

/** The link of the invite just created: shown only now, until it was used. */
export function InviteLink({ result }: { result: CreateInviteResponse }) {
	return (
		<div className="grid gap-1.5 rounded-lg bg-background p-3">
			<p className="font-medium text-sm">
				Invite link for {result.invite.email}
			</p>
			<p className="text-[13px] text-muted-foreground">
				{result.emailed === false
					? "It was not emailed: send it to them yourself. "
					: null}
				Works once for that email, expires <Ago at={result.invite.expiresAt} />.
				Shown only now.
			</p>
			<div className="flex items-center gap-1">
				<code className="min-w-0 flex-1 truncate font-sans text-xs">
					{result.inviteUrl}
				</code>
				<CopyButton label="Copy invite link" value={result.inviteUrl} />
			</div>
		</div>
	);
}
