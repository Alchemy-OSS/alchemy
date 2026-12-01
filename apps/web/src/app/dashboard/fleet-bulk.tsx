"use client";

import type { GameServerDto } from "@alchemy/shared/api";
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
import { useQueryClient } from "@tanstack/react-query";
import {
	Loader2,
	type LucideIcon,
	Moon,
	Play,
	Power,
	RotateCw,
	Sunrise,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { api } from "@/lib/api";
import {
	type BulkOutcome,
	bulkActionCounts,
	bulkSummary,
	bulkTargets,
	confirmCopy,
	FLEET_ACTION_LABELS,
	FLEET_ACTION_PROGRESS,
	FLEET_ACTIONS,
	type FleetAction,
	needsConfirm,
	runBulk,
} from "@/lib/dashboard-bulk";
import { bulkResultRows } from "@/lib/dashboard-groups";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { TOAST_OFFSET_VAR } from "@/lib/toast-offset";

import {
	BulkGroupAction,
	type BulkResultsState,
	fleetActions,
	resultsToastAction,
} from "./fleet-groups";

const ACTION_ICONS: Record<FleetAction, LucideIcon> = {
	restart: RotateCw,
	sleep: Moon,
	start: Play,
	stop: Power,
	wake: Sunrise,
};

const ESC_KEYS = ["Esc"] as const;

interface Pending {
	action: FleetAction;
	players: number;
	skipped: number;
	/** The selected servers the action does not apply to, for the result list. */
	skippedServers?: GameServerDto[];
	targets: GameServerDto[];
}

export interface FleetProgress {
	action: FleetAction;
	done: number;
	total: number;
}

function sendAction(server: GameServerDto, action: FleetAction) {
	if (action === "sleep") {
		return api.hibernate(server.id);
	}
	return action === "wake" ? api.wake(server.id) : api.power(server.id, action);
}

function report(
	action: FleetAction,
	outcome: BulkOutcome<GameServerDto>,
	more?: { label: string; onClick: () => void }
) {
	const [only] = outcome.ok;
	if (only && outcome.ok.length === 1 && outcome.failed.length === 0) {
		if (action === "sleep") {
			toast.success(
				`${only.name} is going to sleep. The world is saved first.`
			);
			return;
		}
		toast.success(
			action === "wake"
				? `Waking ${only.name}…`
				: `${FLEET_ACTION_LABELS[action]} sent to ${only.name}`
		);
		return;
	}
	const summary = bulkSummary(action, outcome);
	if (summary.ok) {
		toast.success(summary.title, { action: more });
	} else {
		toast.error(summary.title, {
			action: more,
			description: summary.detail ?? undefined,
			descriptionClassName: "whitespace-pre-line",
		});
	}
}

/**
 * Power actions on one or many servers: works out who the action applies
 * to, asks first when players would be cut off or several servers stop,
 * then runs it a few servers at a time and reports in one line.
 */
export function useFleetPower({
	playersOnline,
	onDone,
	results,
}: {
	/** Players known to be on a server right now (0 when unknown). */
	playersOnline: (id: string) => number;
	onDone?: (outcome: BulkOutcome<GameServerDto>) => void;
	/** Keeps one result per server for "See each server". */
	results?: BulkResultsState;
}) {
	const queryClient = useQueryClient();
	const [pending, setPending] = useState<Pending | null>(null);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const [progress, setProgress] = useState<FleetProgress | null>(null);
	const running = useRef<boolean>(false);

	const run = useCallback(
		async (
			action: FleetAction,
			targets: GameServerDto[],
			skipped: readonly GameServerDto[] = []
		) => {
			if (running.current || targets.length === 0) {
				return;
			}
			running.current = true;
			setProgress({ action, done: 0, total: targets.length });
			try {
				const outcome = await runBulk(
					targets,
					(server) => sendAction(server, action),
					{
						describeError: (error) => errorMessage(error),
						onProgress: (done, total) => setProgress({ action, done, total }),
					}
				);
				const rows = bulkResultRows(outcome, skipped);
				report(
					action,
					outcome,
					results
						? resultsToastAction(
								{ rows, title: bulkSummary(action, outcome).title },
								results
							)
						: undefined
				);
				onDone?.(outcome);
			} finally {
				running.current = false;
				setProgress(null);
				queryClient.invalidateQueries({ queryKey: queryKeys.servers });
			}
		},
		[onDone, queryClient, results]
	);

	/** Ask for `action` on `servers`. False when it applies to none of them. */
	const request = useCallback(
		(action: FleetAction, servers: readonly GameServerDto[]): boolean => {
			const { targets, skipped } = bulkTargets(servers, action, fleetActions);
			if (targets.length === 0 || running.current) {
				return false;
			}
			const players = targets.reduce(
				(sum, server) => sum + playersOnline(server.id),
				0
			);
			if (needsConfirm(action, targets.length, players)) {
				setPending({
					action,
					players,
					skipped: skipped.length,
					skippedServers: skipped,
					targets,
				});
				setConfirmOpen(true);
			} else {
				run(action, targets, skipped);
			}
			return true;
		},
		[playersOnline, run]
	);

	const confirm = useCallback(() => {
		setConfirmOpen(false);
		if (pending) {
			run(pending.action, pending.targets, pending.skippedServers);
		}
	}, [pending, run]);

	return {
		confirm,
		confirmOpen,
		pending,
		progress,
		request,
		setConfirmOpen,
	};
}

export type FleetPower = ReturnType<typeof useFleetPower>;

/** "Stop 3 servers?" with what it means for the players on them. */
export function FleetConfirmDialog({ power }: { power: FleetPower }) {
	const { pending } = power;
	const copy = pending
		? confirmCopy(
				pending.action,
				pending.targets,
				pending.players,
				pending.skipped
			)
		: null;
	return (
		<AlertDialog onOpenChange={power.setConfirmOpen} open={power.confirmOpen}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{copy?.title}</AlertDialogTitle>
					<AlertDialogDescription>{copy?.description}</AlertDialogDescription>
				</AlertDialogHeader>
				{pending && pending.targets.length > 1 ? (
					<ul className="max-h-40 overflow-y-auto text-[13px] text-muted-foreground">
						{pending.targets.map((server) => (
							<li className="truncate py-0.5" key={server.id}>
								{server.name}
							</li>
						))}
					</ul>
				) : null}
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={power.confirm}
						variant={pending?.action === "stop" ? "destructive" : "default"}
					>
						{copy?.confirmLabel}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function BulkButton({
	action,
	count,
	total,
	disabled,
	onRun,
}: {
	action: FleetAction;
	count: number;
	total: number;
	disabled: boolean;
	onRun: (action: FleetAction) => void;
}) {
	const Icon = ACTION_ICONS[action];
	const onClick = useCallback(() => onRun(action), [action, onRun]);
	return (
		<Button
			disabled={disabled}
			onClick={onClick}
			size="sm"
			title={
				count === total
					? undefined
					: `Applies to ${count} of the ${total} selected`
			}
			variant="ghost"
		>
			<Icon />
			{FLEET_ACTION_LABELS[action]}
			{count === total ? null : (
				<span className="text-muted-foreground tabular-nums">{count}</span>
			)}
		</Button>
	);
}

/** Lifts toasts above the bar for as long as it shows. */
function useToastsAbove(px: number) {
	useEffect(() => {
		const root = document.documentElement;
		const before = root.style.getPropertyValue(TOAST_OFFSET_VAR);
		root.style.setProperty(TOAST_OFFSET_VAR, `${px}px`);
		return () => {
			if (before) {
				root.style.setProperty(TOAST_OFFSET_VAR, before);
			} else {
				root.style.removeProperty(TOAST_OFFSET_VAR);
			}
		};
	}, [px]);
}

/**
 * The bar that appears while servers are selected: how many, the power
 * actions that apply to them, and a way out.
 */
export function BulkBar({
	selected,
	allSelected,
	power,
	onClear,
	onSelectAll,
	results,
	servers,
}: {
	selected: readonly GameServerDto[];
	/** Every server on screen is selected already. */
	allSelected: boolean;
	power: FleetPower;
	onClear: () => void;
	onSelectAll: () => void;
	/** With `servers`, adds "Group" (move the selection to a server group). */
	results?: BulkResultsState;
	/** Every server on the dashboard, for the group names in use. */
	servers?: readonly GameServerDto[];
}) {
	useToastsAbove(76);
	const counts = useMemo(
		() => bulkActionCounts(selected, fleetActions),
		[selected]
	);
	const { progress, request } = power;
	const onRun = useCallback(
		(action: FleetAction) => {
			request(action, selected);
		},
		[request, selected]
	);
	const actions = FLEET_ACTIONS.filter((action) => counts[action] > 0);
	return (
		<div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
			<div
				aria-label="Selected servers"
				className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border bg-popover p-1 pl-3 text-popover-foreground shadow-lg [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				role="toolbar"
			>
				<span
					aria-live="polite"
					className="mr-2 flex shrink-0 items-center gap-2 whitespace-nowrap text-[13px] tabular-nums"
				>
					{progress ? (
						<>
							<Loader2 className="size-3.5 animate-spin" />
							{FLEET_ACTION_PROGRESS[progress.action]} {progress.done} of{" "}
							{progress.total}
						</>
					) : (
						`${selected.length} selected`
					)}
				</span>
				{actions.map((action) => (
					<BulkButton
						action={action}
						count={counts[action]}
						disabled={progress !== null}
						key={action}
						onRun={onRun}
						total={selected.length}
					/>
				))}
				{results && servers ? (
					<BulkGroupAction
						disabled={progress !== null}
						results={results}
						selected={selected}
						servers={servers}
					/>
				) : null}
				{actions.length === 0 && !progress ? (
					<span className="shrink-0 whitespace-nowrap px-2 text-[13px] text-muted-foreground">
						Nothing to start or stop here
					</span>
				) : null}
				{allSelected ? null : (
					<Button
						className="shrink-0"
						disabled={progress !== null}
						onClick={onSelectAll}
						size="sm"
						variant="ghost"
					>
						Select all
					</Button>
				)}
				<Button
					aria-label="Clear selection"
					className="ml-1 shrink-0"
					onClick={onClear}
					size="sm"
					title="Clear selection"
					variant="ghost"
				>
					<X />
					<Keys className="hidden md:inline-flex" keys={ESC_KEYS} />
				</Button>
			</div>
		</div>
	);
}
