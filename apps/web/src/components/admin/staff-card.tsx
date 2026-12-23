"use client";

import {
	RESET_REASON_MAX,
	RESET_REASON_MIN,
	type StaffMemberDto,
} from "@alchemy/shared/staff-sign-in";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

import { SAMPLE_STAFF } from "./skeleton-samples";

/** The admins, how each signs in, and the reset for a lost device (#119). */
export function StaffCard() {
	const [resetting, setResetting] = useState<StaffMemberDto | null>(null);
	const staff = useQuery({
		queryFn: api.admin.staff,
		queryKey: queryKeys.adminStaff,
		retry: false,
	});
	const close = useCallback(() => setResetting(null), []);
	return (
		<Card>
			<CardHeader>
				<CardTitle>Admins</CardTitle>
				<CardDescription>
					Everyone here needs an authenticator app or a passkey. Reset someone
					only after they lost their device and their recovery codes.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{staff.isError ? (
					<p className="text-muted-foreground text-sm">
						{errorMessage(staff.error)}
					</p>
				) : (
					<SkeletonOf
						data={staff.data?.members}
						id="admin-staff"
						label="Loading the admins"
						sample={SAMPLE_STAFF}
					>
						{(members) => (
							<ul className="divide-y divide-background text-sm">
								{members.map((member) => (
									<StaffRow
										key={member.email}
										member={member}
										onReset={setResetting}
									/>
								))}
							</ul>
						)}
					</SkeletonOf>
				)}
			</CardContent>
			{resetting?.id ? (
				<ResetDialog
					email={resetting.email}
					key={resetting.id}
					onClose={close}
					userId={resetting.id}
				/>
			) : null}
		</Card>
	);
}

function methodsText({ id, methods }: StaffMemberDto): string {
	if (id === null) {
		return "No account yet";
	}
	const names = [
		methods.authenticator ? "Authenticator app" : null,
		methods.passkey ? "Passkey" : null,
	].filter((name) => name !== null);
	return names.length > 0 ? names.join(" · ") : "Not set up";
}

function StaffRow({
	member,
	onReset,
}: {
	member: StaffMemberDto;
	onReset: (member: StaffMemberDto) => void;
}) {
	const open = useCallback(() => onReset(member), [member, onReset]);
	const { methods } = member;
	const hasMethod = methods.authenticator || methods.passkey;
	return (
		<li className="flex flex-wrap items-center justify-between gap-2 py-2">
			<div className="min-w-0">
				<p className="truncate">
					{member.email}
					{member.you ? (
						<span className="text-muted-foreground"> · You</span>
					) : null}
				</p>
				<p className="text-muted-foreground text-xs">{methodsText(member)}</p>
			</div>
			{hasMethod && !member.you ? (
				<Button onClick={open} size="sm" variant="outline">
					Reset
				</Button>
			) : null}
		</li>
	);
}

function ResetDialog({
	email,
	onClose,
	userId,
}: {
	email: string;
	onClose: () => void;
	userId: string;
}) {
	const queryClient = useQueryClient();
	const reasonId = useId();
	const [reason, setReason] = useState("");
	const reset = useMutation({
		mutationFn: () => api.admin.resetStaff(userId, { reason: reason.trim() }),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.adminStaff }),
		onSuccess: () => {
			toast.success(`${email} is signed out and can set up a new device`);
			onClose();
		},
	});
	const onReason = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setReason(event.target.value),
		[]
	);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	const submit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			reset.mutate();
		},
		[reset]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<form className="grid gap-4" onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>Reset how they sign in?</DialogTitle>
						<DialogDescription>
							Make sure it is really {email} asking. Their authenticator app,
							passkeys, recovery codes and API keys stop working and they are
							signed out everywhere. They sign in with their password, set up a
							new method and can turn the API keys back on.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={reasonId}>Reason (kept in the audit log)</Label>
						<Input
							id={reasonId}
							maxLength={RESET_REASON_MAX}
							onChange={onReason}
							required
							value={reason}
						/>
					</div>
					{reset.isError ? (
						<p className="text-destructive text-sm" role="alert">
							{errorMessage(reset.error)}
						</p>
					) : null}
					<DialogFooter>
						<Button onClick={onClose} type="button" variant="outline">
							Cancel
						</Button>
						<Button
							disabled={
								reset.isPending || reason.trim().length < RESET_REASON_MIN
							}
							type="submit"
							variant="destructive"
						>
							{reset.isPending ? <Loader2 className="animate-spin" /> : null}
							Reset
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
