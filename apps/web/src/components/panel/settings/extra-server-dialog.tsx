"use client";

import type { GameId } from "@alchemy/shared/games";
import type { PlanAddonsDto } from "@alchemy/shared/plan-addons";
import { Button } from "@alchemy/ui/components/button";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { EulaCheckbox } from "@/components/eula-checkbox";
import { errorMessage } from "@/lib/errors";
import { extraServerGames, planAddonsKey } from "@/lib/panel/plan-addons";
import { planAddonsApi } from "@/lib/panel/plan-addons-api";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

import { usePanel } from "../panel-context";

/**
 * Create one of the extra servers already paid for: same plan and region
 * as this server, any game the plan can run. Nothing is charged here.
 */
export function ExtraServerDialog({
	dto,
	onOpenChange,
	open,
}: {
	dto: PlanAddonsDto;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const { plan, server } = usePanel();
	const router = useRouter();
	const queryClient = useQueryClient();
	const nameId = useId();
	const gameId = useId();
	const games = useMemo(() => extraServerGames(plan), [plan]);
	const [name, setName] = useState(
		`${server.name} ${dto.extraServers.servers.length + 2}`.slice(0, 48)
	);
	const [game, setGame] = useState<GameId>(
		games.some((candidate) => candidate.id === server.gameId)
			? server.gameId
			: (games[0]?.id ?? server.gameId)
	);
	const [eulaAccepted, setEulaAccepted] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const chosen = games.find((candidate) => candidate.id === game);
	const create = useMutation({
		mutationFn: () =>
			planAddonsApi.createServer(server.id, {
				...(chosen?.eula ? { acceptEula: true as const } : {}),
				gameId: game,
				name: name.trim(),
			}),
		onError: (cause) => setError(errorMessage(cause)),
		onSuccess: (result) => {
			queryClient.invalidateQueries({ queryKey: planAddonsKey(server.id) });
			queryClient.invalidateQueries({ queryKey: queryKeys.servers });
			toast.success(`Extra server "${result.server.name}" is being set up`);
			onOpenChange(false);
			router.push(routes.server(result.server.id));
		},
	});
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (name.trim().length < 2) {
				setError("Give the server a name of at least 2 characters");
				return;
			}
			if (chosen?.eula && !eulaAccepted) {
				setError(`Accept the ${chosen.eula.name} to create the server`);
				return;
			}
			setError(null);
			create.mutate();
		},
		[chosen, create, eulaAccepted, name]
	);
	const onGame = useCallback(
		(value: string | null) => {
			const next = games.find((candidate) => candidate.id === value);
			if (next) {
				setGame(next.id);
			}
		},
		[games]
	);
	const onName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="sm:max-w-md">
				<form className="grid gap-5" onSubmit={onSubmit}>
					<DialogHeader>
						<DialogTitle>Create extra server</DialogTitle>
						<DialogDescription>
							A new server on the {plan.name} plan in the same region, already
							paid with your extra servers. Nothing more is charged.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={nameId}>Name</Label>
						<Input
							id={nameId}
							maxLength={48}
							onChange={onName}
							value={name}
						/>
					</div>
					<div className="grid gap-1.5">
						<Label htmlFor={gameId}>Game</Label>
						<Select onValueChange={onGame} value={game}>
							<SelectTrigger id={gameId}>
								<SelectValue>{chosen?.name ?? "Choose a game"}</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{games.map((candidate) => (
									<SelectItem key={candidate.id} value={candidate.id}>
										{candidate.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					{chosen?.eula ? (
						<EulaCheckbox
							checked={eulaAccepted}
							eula={chosen.eula}
							onCheckedChange={setEulaAccepted}
						/>
					) : null}
					{error ? (
						<p className="text-destructive text-sm" role="alert">
							{error}
						</p>
					) : null}
					<DialogFooter>
						<Button
							onClick={close}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={create.isPending} type="submit">
							{create.isPending ? <Loader2 className="animate-spin" /> : null}
							Create server
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
