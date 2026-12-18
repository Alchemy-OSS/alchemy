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
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Unplug } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

import { usePanel } from "../panel-context";

/**
 * Detach an adopted server (#55). Alchemy never created the machine, so it
 * cannot reinstall or delete it: an operator can only stop managing it.
 * The machine, the game, its address and its files stay exactly as they are.
 */
export function DetachAction() {
	const { server } = usePanel();
	const router = useRouter();
	const queryClient = useQueryClient();
	const inputId = useId();
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState("");
	const mutation = useMutation({
		mutationFn: () => api.admin.detachServer(server.id),
		onError: (error) => toast.error(`Detach failed: ${errorMessage(error)}`),
		onSuccess: () => {
			queryClient.removeQueries({
				exact: true,
				queryKey: queryKeys.server(server.id),
			});
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(`${server.name} is detached and keeps running`);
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
	const onSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (matches && !mutation.isPending) {
				mutation.mutate();
			}
		},
		[matches, mutation]
	);
	const gone = server.status === "deleted";
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Detach from Alchemy</p>
				<p className="text-muted-foreground text-xs">
					Stops managing this server. The machine, the game, its address and its
					files keep running as they are.
				</p>
			</div>
			<Button disabled={gone} onClick={openDialog} variant="destructive">
				<Unplug /> Detach
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<form className="grid gap-4" onSubmit={onSubmit}>
						<AlertDialogHeader>
							<AlertDialogTitle>Detach {server.name}?</AlertDialogTitle>
							<AlertDialogDescription render={<div />}>
								<ul className="list-disc space-y-1 pl-4 text-left">
									<li>
										It leaves your dashboard and Alchemy stops all jobs on it.
									</li>
									<li>
										The agent's key stops working, so the agent on the machine
										can no longer connect.
									</li>
									<li>
										Nothing on the machine is stopped, changed or deleted.
										Players keep the same address.
									</li>
									<li>To manage it here again, adopt it again.</li>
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
								Detach server
							</AlertDialogAction>
						</AlertDialogFooter>
					</form>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
