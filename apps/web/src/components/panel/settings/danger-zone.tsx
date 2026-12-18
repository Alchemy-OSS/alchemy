"use client";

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
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	type DeleteCounts,
	deleteConsequences,
} from "@/lib/panel/delete-consequences";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { useAccount } from "@/lib/use-billing";

import { agentAvailable, usePanel } from "../panel-context";
import { DetachAction } from "./detach-action";

/**
 * The danger zone at the end of Settings: reinstall and delete, or, for an
 * adopted server, only Detach (operators).
 */
function ReinstallAction() {
	const { server } = usePanel();
	const [open, setOpen] = useState(false);
	const [wipe, setWipe] = useState(false);
	const checkboxId = useId();
	const mutation = useMutation({
		mutationFn: () => api.reinstall(server.id, wipe),
		onError: (error) => toast.error(`Reinstall failed: ${errorMessage(error)}`),
		onSuccess: () => {
			toast.success(
				wipe ? "Reinstalling with a clean data folder" : "Reinstalling"
			);
			setOpen(false);
			setWipe(false);
		},
	});
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!mutation.isPending) {
				setOpen(next);
			}
		},
		[mutation.isPending]
	);
	const openDialog = useCallback(() => setOpen(true), []);
	const onWipe = useCallback((checked: boolean) => setWipe(checked), []);
	const confirm = useCallback(() => mutation.mutate(), [mutation]);
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Reinstall game</p>
				<p className="text-muted-foreground text-xs">
					Installs the game again from scratch. You can also choose to wipe all
					game data.
				</p>
				{server.agentConnected ? null : (
					<p className="text-muted-foreground text-xs">
						Only works while we can reach the server. If setup failed, use Retry
						deployment on the panel instead.
					</p>
				)}
			</div>
			<Button
				disabled={!server.agentConnected}
				onClick={openDialog}
				variant="outline"
			>
				<RefreshCcw /> Reinstall
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Reinstall {server.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							The server stops and the game files are installed again. Your
							worlds and files stay unless you tick Wipe data.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<div className="flex items-start gap-2">
						<Checkbox checked={wipe} id={checkboxId} onCheckedChange={onWipe} />
						<Label className="grid gap-0.5" htmlFor={checkboxId}>
							<span>Wipe data</span>
							<span className="font-normal text-muted-foreground text-xs">
								Permanently deletes worlds, settings, plugins and maps.
							</span>
						</Label>
					</div>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={mutation.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={mutation.isPending}
							onClick={confirm}
							variant={wipe ? "destructive" : "default"}
						>
							{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
							{wipe ? "Wipe & reinstall" : "Reinstall"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/** Real counts for the delete confirmation, loaded only while it is open. */
function useDeleteCounts(open: boolean): DeleteCounts {
	const { server, can, isOwner } = usePanel();
	const backups = useQuery({
		enabled: open && can("backups") && agentAvailable(server),
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
	});
	const schedules = useQuery({
		enabled: open && can("schedules"),
		queryFn: () => api.schedules.list(server.id),
		queryKey: panelKeys.schedules(server.id),
	});
	const members = useQuery({
		enabled: open && isOwner,
		queryFn: () => api.members.list(server.id),
		queryKey: panelKeys.members(server.id),
	});
	return {
		backups: backups.data?.backups.length ?? null,
		invites: members.data
			? members.data.invites.filter((invite) => invite.status === "pending")
					.length
			: null,
		members: members.data
			? members.data.members.filter((member) => member.role !== "owner").length
			: null,
		schedules: schedules.data?.schedules.length ?? null,
	};
}

function DeleteAction() {
	const { server } = usePanel();
	const router = useRouter();
	const queryClient = useQueryClient();
	const inputId = useId();
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState("");
	const counts = useDeleteCounts(open);
	const consequences = deleteConsequences(
		counts,
		server.billing.mode !== "free"
	);
	const mutation = useMutation({
		mutationFn: () => api.deleteServer(server.id),
		onError: (error) => toast.error(`Delete failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData(queryKeys.server(server.id), next);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(`${server.name} is being deleted`);
			setOpen(false);
			router.push(routes.dashboard);
		},
	});
	const matches = typed.trim() === server.name;
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!mutation.isPending) {
				setOpen(next);
				setTyped("");
			}
		},
		[mutation.isPending]
	);
	const openDialog = useCallback(() => setOpen(true), []);
	const onTyped = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setTyped(event.target.value),
		[]
	);
	// A form, so Enter in the name field confirms (v3 U11).
	const onSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (matches && !mutation.isPending) {
				mutation.mutate();
			}
		},
		[matches, mutation]
	);
	const deleting = server.status === "deleting" || server.status === "deleted";
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Delete server</p>
				<p className="text-muted-foreground text-xs">
					Cancels billing and removes the server, its files, address and
					backups. This cannot be undone.
				</p>
			</div>
			<Button disabled={deleting} onClick={openDialog} variant="destructive">
				<Trash2 /> Delete
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<form className="grid gap-4" onSubmit={onSubmit}>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete {server.name} forever?</AlertDialogTitle>
							<AlertDialogDescription render={<div />}>
								<ul className="list-disc space-y-1 pl-4 text-left">
									{consequences.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							</AlertDialogDescription>
						</AlertDialogHeader>
						<div className="grid gap-1.5">
							<Label htmlFor={inputId}>
								Type <span className="font-semibold">{server.name}</span> to
								confirm
							</Label>
							<Input
								autoCapitalize="off"
								autoComplete="off"
								autoCorrect="off"
								autoFocus
								id={inputId}
								onChange={onTyped}
								spellCheck={false}
								value={typed}
							/>
						</div>
						<AlertDialogFooter>
							<AlertDialogCancel disabled={mutation.isPending} type="button">
								Cancel
							</AlertDialogCancel>
							<AlertDialogAction
								disabled={!matches || mutation.isPending}
								type="submit"
								variant="destructive"
							>
								{mutation.isPending ? (
									<Loader2 className="animate-spin" />
								) : null}
								Delete server
							</AlertDialogAction>
						</AlertDialogFooter>
					</form>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

export function DangerZone() {
	const { can, server } = usePanel();
	const account = useAccount();
	// Alchemy never created an adopted server: it refuses to reinstall or
	// delete one, and only an operator can detach it (#55).
	const adopted = server.adopted === true;
	const canReinstall = !adopted && can("power");
	const canDelete = !adopted && can("delete");
	const canDetach = adopted && account.data?.isAdmin === true;
	if (!(canReinstall || canDelete || canDetach)) {
		return null;
	}
	return (
		<Card className="bg-destructive/8">
			<CardHeader>
				<CardTitle className="text-destructive">Danger zone</CardTitle>
			</CardHeader>
			<CardContent className="grid gap-6 py-4">
				{canReinstall ? <ReinstallAction /> : null}
				{canDelete ? <DeleteAction /> : null}
				{canDetach ? <DetachAction /> : null}
			</CardContent>
		</Card>
	);
}
