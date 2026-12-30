"use client";

import {
	type GrantablePermission,
	type InviteDto,
	MAX_MEMBERS_PER_SERVER,
	type MemberDto,
} from "@alchemy/shared/permissions";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { Badge } from "@alchemy/ui/components/badge";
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
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Mail, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { Ago, AgoTime } from "@/components/ago-time";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { permissionsChanged } from "@/lib/panel/access";
import { formatAgo } from "@/lib/panel/format";
import { memberMutation } from "@/lib/panel/member-mutation";
import { panelKeys } from "@/lib/panel/queries";
import {
	type CreatedInvite,
	grantableOn,
	inviteLinkOpen,
	mayManage,
} from "@/lib/panel/settings-members";

import { usePanel } from "../panel-context";
import { InviteForm, InviteLink } from "./invite-form";
import { MemberAvatar } from "./member-avatar";
import { PermissionChips, PermissionPicker } from "./permission-picker";
import { OwnerTransfer } from "./transfer-ownership";

function EditMemberDialog({
	grantable,
	member,
	onClose,
}: {
	grantable: readonly GrantablePermission[];
	member: MemberDto | null;
	onClose: () => void;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const [permissions, setPermissions] = useState<GrantablePermission[]>(
		member?.permissions ?? []
	);
	const mutation = useMutation(
		memberMutation(queryClient, server.id, {
			mutationFn: () =>
				api.members.update(server.id, member?.id ?? "", permissions),
			onError: (error) =>
				toast.error(`Could not update permissions: ${errorMessage(error)}`),
			onSuccess: (next) => {
				toast.success(`Updated ${next.name}'s permissions`);
				onClose();
			},
		})
	);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || mutation.isPending)) {
				onClose();
			}
		},
		[mutation.isPending, onClose]
	);
	const save = useCallback(() => mutation.mutate(), [mutation]);
	const changed =
		member !== null && permissionsChanged(member.permissions, permissions);
	return (
		<Dialog onOpenChange={onOpenChange} open={member !== null}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Permissions for {member?.name}</DialogTitle>
					<DialogDescription>{member?.email}</DialogDescription>
				</DialogHeader>
				<PermissionPicker
					disabled={mutation.isPending}
					grantable={grantable}
					onChange={setPermissions}
					value={permissions}
				/>
				<DialogFooter>
					<Button
						disabled={mutation.isPending}
						onClick={onClose}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={
							!changed || permissions.length === 0 || mutation.isPending
						}
						onClick={save}
					>
						{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
						Save permissions
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function MemberRow({
	member,
	onEdit,
	onRemove,
}: {
	member: MemberDto;
	onEdit: (member: MemberDto) => void;
	onRemove: (member: MemberDto) => void;
}) {
	const edit = useCallback(() => onEdit(member), [member, onEdit]);
	const remove = useCallback(() => onRemove(member), [member, onRemove]);
	const owner = member.role === "owner";
	return (
		<li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
			<div className="flex min-w-0 flex-1 items-center gap-3">
				<MemberAvatar member={member} />
				<div className="min-w-0">
					<p className="flex items-center gap-2 truncate font-medium text-sm">
						{member.name}
						{owner ? <Badge variant="secondary">Owner</Badge> : null}
					</p>
					<p className="truncate text-muted-foreground text-xs">
						{member.email}
						{owner ? null : ` · joined ${formatAgo(member.createdAt)}`}
					</p>
					{owner ? null : (
						<PermissionChips
							className="mt-1.5"
							permissions={member.permissions}
						/>
					)}
				</div>
			</div>
			{owner ? (
				<span className="text-muted-foreground text-xs">All permissions</span>
			) : null}
			{mayManage(member) ? (
				<div className="flex items-center gap-1">
					<Button onClick={edit} size="sm" variant="outline">
						<ShieldCheck /> Permissions
					</Button>
					<Button
						aria-label={`Remove ${member.name}`}
						onClick={remove}
						size="icon-sm"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			) : null}
		</li>
	);
}

function InviteRow({
	invite,
	onRevoke,
	pending,
}: {
	invite: InviteDto;
	onRevoke: (invite: InviteDto) => void;
	pending: boolean;
}) {
	const revoke = useCallback(() => onRevoke(invite), [invite, onRevoke]);
	const expired = invite.status === "expired";
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="flex min-w-0 flex-1 items-center gap-3">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-muted-foreground">
					<Mail className="size-3.5" />
				</span>
				<div className="min-w-0">
					<p className="flex items-center gap-2 truncate text-sm">
						{invite.email}
						<Badge variant={expired ? "destructive" : "outline"}>
							{expired ? "Expired" : "Pending"}
						</Badge>
					</p>
					<p className="truncate text-muted-foreground text-xs">
						Invited by {invite.invitedBy} <Ago at={invite.createdAt} /> ·{" "}
						{expired ? "expired" : "expires"} <AgoTime at={invite.expiresAt} />
					</p>
					<PermissionChips
						className="mt-1.5"
						permissions={invite.permissions}
					/>
				</div>
			</div>
			{mayManage(invite) ? (
				<Button disabled={pending} onClick={revoke} size="sm" variant="ghost">
					{pending ? <Loader2 className="animate-spin" /> : <Trash2 />}
					{expired ? "Remove" : "Revoke"}
				</Button>
			) : null}
		</li>
	);
}

type Confirm =
	| { kind: "remove"; member: MemberDto }
	| { kind: "revoke"; invite: InviteDto }
	| null;

/**
 * Members, pending invitations and the invite form (F5), for the owner and
 * for members who may manage members. The latter only manage people whose
 * permissions they all hold themselves.
 */
export function MembersCard() {
	const { access, isOwner, server } = usePanel();
	const queryClient = useQueryClient();
	const query = useQuery({
		queryFn: () => api.members.list(server.id),
		queryKey: panelKeys.members(server.id),
	});
	const [editing, setEditing] = useState<MemberDto | null>(null);
	const [confirm, setConfirm] = useState<Confirm>(null);
	const [lastInvite, setLastInvite] = useState<CreatedInvite | null>(null);

	const remove = useMutation(
		memberMutation(queryClient, server.id, {
			mutationFn: (member: MemberDto) =>
				api.members.remove(server.id, member.id),
			onError: (error) => toast.error(`Remove failed: ${errorMessage(error)}`),
			onSuccess: (_data, member) =>
				toast.success(`${member.name} no longer has access`),
		})
	);
	const revoke = useMutation(
		memberMutation(queryClient, server.id, {
			mutationFn: (invite: InviteDto) =>
				api.members.revokeInvite(server.id, invite.id),
			onError: (error) => toast.error(`Revoke failed: ${errorMessage(error)}`),
			onSuccess: (_data, invite) => {
				setLastInvite((prev) =>
					prev?.result.invite.id === invite.id ? null : prev
				);
				toast.success(`Invitation for ${invite.email} revoked`);
			},
		})
	);

	const onEdit = useCallback((member: MemberDto) => setEditing(member), []);
	const closeEdit = useCallback(() => setEditing(null), []);
	const onRemove = useCallback(
		(member: MemberDto) => setConfirm({ kind: "remove", member }),
		[]
	);
	const onRevoke = useCallback(
		(invite: InviteDto) => setConfirm({ invite, kind: "revoke" }),
		[]
	);
	const onConfirmOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setConfirm(null);
		}
	}, []);
	const onConfirm = useCallback(() => {
		if (confirm?.kind === "remove") {
			remove.mutate(confirm.member);
		} else if (confirm?.kind === "revoke") {
			revoke.mutate(confirm.invite);
		}
		setConfirm(null);
	}, [confirm, remove, revoke]);

	const members = query.data?.members ?? [];
	const invites = (query.data?.invites ?? []).filter(
		(invite) => invite.status === "pending" || invite.status === "expired"
	);
	const seats =
		members.filter((m) => m.role === "member").length +
		invites.filter((i) => i.status === "pending").length;
	const full = seats >= MAX_MEMBERS_PER_SERVER;
	const grantable = grantableOn(query.data, access);

	let list: React.ReactNode;
	if (query.isPending) {
		list = (
			<div className="space-y-2">
				<Skeleton className="h-12" />
				<Skeleton className="h-12" />
			</div>
		);
	} else if (query.isError) {
		list = (
			<p className="text-muted-foreground text-sm">
				Couldn't load members: {errorMessage(query.error)}
			</p>
		);
	} else {
		list = (
			<>
				<ul className="rounded-lg bg-background px-3">
					{members.map((member) => (
						<MemberRow
							key={member.id}
							member={member}
							onEdit={onEdit}
							onRemove={onRemove}
						/>
					))}
				</ul>
				{invites.length > 0 ? (
					<div className="mt-4">
						<h3 className="font-medium text-sm">Pending invitations</h3>
						<ul className="mt-2 rounded-lg bg-background px-3">
							{invites.map((invite) => (
								<InviteRow
									invite={invite}
									key={invite.id}
									onRevoke={onRevoke}
									pending={
										revoke.isPending && revoke.variables?.id === invite.id
									}
								/>
							))}
						</ul>
					</div>
				) : null}
			</>
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>Members</CardTitle>
				<CardDescription>
					Invite friends or staff to help run {server.name}. Billing and
					deleting the server always stay with {isOwner ? "you" : "the owner"}.{" "}
					{isOwner
						? null
						: "You can manage people who have no permissions beyond your own. "}
					{seats}/{MAX_MEMBERS_PER_SERVER} seats used.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-6 py-4">
				<div>{list}</div>
				{lastInvite &&
				inviteLinkOpen(lastInvite, query.data?.invites, query.dataUpdatedAt) ? (
					<InviteLink result={lastInvite.result} />
				) : null}
				<div className="pt-4">
					{full ? (
						<p className="mb-3 text-muted-foreground text-xs">
							All {MAX_MEMBERS_PER_SERVER} seats are used. Remove a member or
							revoke an invite to invite someone else.
						</p>
					) : null}
					<InviteForm
						disabled={full}
						grantable={grantable}
						onCreated={setLastInvite}
					/>
				</div>
				{isOwner && query.isSuccess ? (
					<OwnerTransfer members={members} />
				) : null}
			</CardContent>
			<EditMemberDialog
				grantable={grantable}
				key={editing?.id ?? "none"}
				member={editing}
				onClose={closeEdit}
			/>
			<AlertDialog onOpenChange={onConfirmOpenChange} open={confirm !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.kind === "remove"
								? `Remove ${confirm.member.name}?`
								: "Revoke this invitation?"}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.kind === "remove"
								? "They lose access immediately, including open consoles."
								: `The link sent to ${confirm?.kind === "revoke" ? confirm.invite.email : ""} stops working.`}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={onConfirm} variant="destructive">
							{confirm?.kind === "remove" ? "Remove" : "Revoke"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
