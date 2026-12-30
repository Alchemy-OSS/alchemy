"use client";

import { SELF_MEMBER_ID } from "@alchemy/shared/permissions";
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
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { endLeaving, startLeaving } from "@/lib/panel/leaving";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

import { usePanel } from "../panel-context";
import { PermissionChips } from "./permission-picker";
import { TransferOffer } from "./transfer-ownership";

/** Member view: what you can do here and a way to leave (F5). */
export function MembershipCard() {
	const { server, access } = usePanel();
	const router = useRouter();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const leave = useMutation({
		mutationFn: () => api.members.remove(server.id, SELF_MEMBER_ID),
		onError: (error) => {
			endLeaving(server.id);
			toast.error(`Could not leave: ${errorMessage(error)}`);
		},
		onMutate: () => startLeaving(server.id),
		onSuccess: () => {
			queryClient.removeQueries({ queryKey: queryKeys.server(server.id) });
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(`You left ${server.name}`);
			router.push(routes.dashboard);
		},
	});
	const openDialog = useCallback(() => setOpen(true), []);
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!leave.isPending) {
				setOpen(next);
			}
		},
		[leave.isPending]
	);
	const confirm = useCallback(() => leave.mutate(), [leave]);
	return (
		<Card>
			<CardHeader>
				<CardTitle>Your access</CardTitle>
				<CardDescription>
					This server is shared with you. The owner manages billing and can
					change what you're allowed to do.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 py-4">
				<TransferOffer />
				<PermissionChips permissions={access.permissions} />
			</CardContent>
			<CardFooter className="justify-end">
				<Button onClick={openDialog} variant="outline">
					<LogOut /> Leave server
				</Button>
			</CardFooter>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Leave {server.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							You lose access right away. The owner can invite you again.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={leave.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={leave.isPending}
							onClick={confirm}
							variant="destructive"
						>
							{leave.isPending ? <Loader2 className="animate-spin" /> : null}
							Leave server
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
