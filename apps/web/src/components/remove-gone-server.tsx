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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

/**
 * Removes a server whose machine was deleted outside Alchemy, after asking:
 * on its owner's dashboard and on the admins' fleet page.
 */
export function RemoveGoneServer({
	name,
	serverId,
}: {
	name: string;
	serverId: string;
}) {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const remove = useMutation({
		mutationFn: () => api.deleteServer(serverId),
		onError: (error) => toast.error(`Remove failed: ${errorMessage(error)}`),
		onSuccess: () => {
			toast.success(`${name} is being removed`);
			setOpen(false);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			queryClient.invalidateQueries({ queryKey: queryKeys.adminFleet });
		},
	});
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!remove.isPending) {
				setOpen(next);
			}
		},
		[remove.isPending]
	);
	const ask = useCallback(() => setOpen(true), []);
	const confirm = useCallback(() => remove.mutate(), [remove]);
	return (
		<>
			<Button onClick={ask} size="sm" variant="destructive">
				<Trash2 /> Remove
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Remove {name}?</AlertDialogTitle>
						<AlertDialogDescription>
							Its machine was deleted outside Alchemy. This removes the server
							from the list, along with its backups. It cannot be undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={remove.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={remove.isPending}
							onClick={confirm}
							variant="destructive"
						>
							{remove.isPending ? <Loader2 className="animate-spin" /> : null}
							Remove server
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
