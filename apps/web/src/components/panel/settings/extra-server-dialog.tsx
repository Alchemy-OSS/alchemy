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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { ChoiceCard } from "@/components/choice-card";
import { EulaCheckbox } from "@/components/eula-checkbox";
import { GameIcon } from "@/components/game-icon";
import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import { errorMessage } from "@/lib/errors";
import { filterGames } from "@/lib/game-search";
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
	const [query, setQuery] = useState("");
	const shown = useMemo(() => filterGames(games, query), [games, query]);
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
	const onFirstMatch = useCallback(() => {
		const [first] = shown;
		if (first) {
			setGame(first.id);
		}
	}, [shown]);
	const clearQuery = useCallback(() => setQuery(""), []);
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
						<Input id={nameId} maxLength={48} onChange={onName} value={name} />
					</div>
					<fieldset
						aria-describedby={chosen ? gameId : undefined}
						className="grid min-w-0 gap-2"
					>
						<legend className="mb-1.5 font-medium text-sm">Game</legend>
						{chosen ? (
							<p className="text-[13px] text-muted-foreground" id={gameId}>
								Chosen: <span className="text-foreground">{chosen.name}</span>
							</p>
						) : null}
						<GameSearchField
							count={shown.length}
							onChange={setQuery}
							onEnter={onFirstMatch}
							value={query}
						/>
						{shown.length ? (
							<div className="grid gap-1.5 rounded-lg p-0.5 md:max-h-60 md:overflow-y-auto md:overscroll-contain">
								{shown.map((candidate) => (
									<ChoiceCard
										checked={game === candidate.id}
										className="items-center p-3"
										key={candidate.id}
										name="extra-server-game"
										onSelect={onGame}
										value={candidate.id}
									>
										<span className="flex items-center gap-2 text-sm">
											<GameIcon
												className="size-5 shrink-0 text-muted-foreground"
												gameId={candidate.id}
											/>
											{candidate.name}
										</span>
									</ChoiceCard>
								))}
							</div>
						) : (
							<NoGameMatch className="py-6" onClear={clearQuery} />
						)}
					</fieldset>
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
						<Button onClick={close} type="button" variant="outline">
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
