"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { cpuLabel } from "@alchemy/shared/cpu-label";
import {
	getPlan,
	isRetiredPlan,
	type Plan,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { salePausedMessage } from "@alchemy/shared/sale-pauses";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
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
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowDown, ArrowRight, ArrowUp, Loader2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatMemory } from "@/lib/format";
import {
	canChangePlanNow,
	type DiffDirection,
	extraStorageChangedGb,
	extraStorageChoiceNote,
	type PlanDiffRow,
	type PlanOption,
	planCardDescription,
	planChangeBlockedText,
	planChangeExtraStorageText,
	planChangeNotice,
	planChoices,
	planDiff,
	planOptions,
	retiredPlanSuccessor,
	serverExtraStorage,
	trialUpgradeCheckoutUrl,
} from "@/lib/panel/plan-change";
import { panelKeys } from "@/lib/panel/queries";
import {
	FREE_PRICE_LABEL,
	isRecommendedPlan,
	pendingServerPlan,
	planPriceLabel,
	shortPlanName,
} from "@/lib/plans-view";
import { queryKeys } from "@/lib/query-keys";
import {
	markTrialUpgrade,
	nothingToPay,
	planPaymentMode,
	trialPlan,
	trialUpgradeNotice,
	upgradeNeedsCheckout,
} from "@/lib/trial-upgrade";
import { useLivePrices } from "@/lib/use-billing";

import { usePanel } from "../panel-context";
import { PlanAddonsCard } from "./plan-addons-card";
import { PlanStorageCard } from "./plan-storage-card";

const ARROWS: Record<DiffDirection, typeof ArrowUp> = {
	down: ArrowDown,
	same: ArrowRight,
	up: ArrowUp,
};

function DiffTable({ rows }: { rows: PlanDiffRow[] }) {
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead />
					<TableHead>Current</TableHead>
					<TableHead>New</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{rows.map((row) => {
					const Icon = ARROWS[row.direction];
					return (
						<TableRow key={row.label}>
							<TableCell className="text-muted-foreground">
								{row.label}
							</TableCell>
							<TableCell className="tabular-nums">{row.from}</TableCell>
							<TableCell className="tabular-nums">
								<span className="inline-flex items-center gap-1">
									{row.to}
									<Icon
										aria-label={row.direction}
										className={cn(
											"size-3",
											row.direction === "up" && "text-foreground",
											row.direction === "down" && "text-muted-foreground",
											row.direction === "same" && "text-muted-foreground"
										)}
									/>
								</span>
							</TableCell>
						</TableRow>
					);
				})}
			</TableBody>
		</Table>
	);
}

function PlanChoice({
	option,
	selected,
	current,
	recommended,
	billingMode,
	cpu,
	onSelect,
}: {
	option: PlanOption;
	selected: boolean;
	current: boolean;
	recommended: boolean;
	billingMode: GameServerDto["billing"]["mode"];
	/** The server's own machine, for its current plan. */
	cpu?: GameServerDto["cpu"];
	onSelect: (plan: Plan) => void;
}) {
	const { plan, check } = option;
	const paused = option.paused === true;
	const disabled = !(check.ok || current) || paused;
	const onClick = useCallback(() => onSelect(plan), [onSelect, plan]);
	let reason: string | undefined;
	if (paused) {
		reason = salePausedMessage(`The ${plan.name} plan`);
	} else if (!(check.ok || current)) {
		reason = check.message;
	}
	const extraNote = current
		? null
		: extraStorageChoiceNote(option, billingMode);
	return (
		<button
			aria-pressed={selected}
			className={cn(
				"flex flex-col items-start gap-1 rounded-lg bg-background p-3 text-left transition-colors",
				"hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
				selected && "bg-accent ring-2 ring-foreground",
				disabled && "cursor-not-allowed opacity-45 hover:bg-background"
			)}
			disabled={disabled || current}
			onClick={onClick}
			title={reason}
			type="button"
		>
			<span className="flex w-full items-center justify-between gap-2">
				<span className="font-medium text-sm">{plan.name}</span>
				{current ? (
					<Badge variant="secondary">
						{isRetiredPlan(plan) ? "Current · retired" : "Current"}
					</Badge>
				) : null}
			</span>
			<span className="text-[13px] text-muted-foreground tabular-nums">
				{cpuLabel(plan, cpu)} · {formatMemory(plan.memoryMb)} · {plan.volumeGb}{" "}
				GB
				{!current && recommended ? " · Recommended" : null}
			</span>
			<span className="text-[13px] tabular-nums">
				{planPriceLabel(plan, billingMode)}
			</span>
			{reason ? (
				<span className="text-[13px] text-muted-foreground">{reason}</span>
			) : null}
			{extraNote ? (
				<span className="text-[13px] text-muted-foreground">{extraNote}</span>
			) : null}
		</button>
	);
}

/** Extra storage and the new price, in the confirmation dialog. */
function ExtraStorageConfirm({
	text,
}: {
	text: ReturnType<typeof planChangeExtraStorageText>;
}) {
	if (!text) {
		return null;
	}
	return (
		<div className="grid gap-1 text-muted-foreground text-sm">
			<p>{text.sentence}</p>
			{text.total ? (
				<p className="font-medium text-foreground">{text.total}</p>
			) : null}
		</div>
	);
}

/**
 * Settings → Plan: resize the server to another plan (F6, owner only).
 * Complimentary servers keep the size they were created with (the API
 * answers 409 `complimentary_server`), so they get no plan picker.
 */
export function PlanCard() {
	const { server } = usePanel();
	if (server.complimentary) {
		return null;
	}
	return (
		<>
			<PlanChangeCard />
			<PlanAddonsCard />
			<PlanStorageCard />
		</>
	);
}

function PlanChangeCard() {
	const { server, plan, game } = usePanel();
	const queryClient = useQueryClient();
	const [target, setTarget] = useState<Plan | null>(null);
	const [confirming, setConfirming] = useState(false);
	const extraStorage = useMemo(() => serverExtraStorage(server), [server]);
	// Live sale pauses: a paused plan cannot be the target.
	const { billingMode: platformMode, salePauses } = useLivePrices();
	const options = useMemo(
		() =>
			planOptions({
				current: plan,
				extraStorage,
				game,
				location: server.location,
				plans: planChoices(plan, SELLABLE_PLAN_LIST),
				salePauses,
			}),
		[extraStorage, game, plan, server.location, salePauses]
	);
	const successor = retiredPlanSuccessor(plan, getPlan, server.location);
	const targetOption = options.find((o) => o.plan.id === target?.id);
	const targetCheck = targetOption?.check;
	const keepsLargerVolume = Boolean(
		targetCheck?.ok && targetCheck.keepsLargerVolume
	);
	const chooseSuccessor = useCallback(() => {
		if (successor) {
			setTarget(successor);
		}
	}, [successor]);
	const mutation = useMutation({
		mutationFn: (next: PlanOption) =>
			api.changePlan(server.id, next.plan.id, next.extraStorageGb),
		onError: (error) => {
			const checkoutUrl = trialUpgradeCheckoutUrl(error);
			if (checkoutUrl) {
				markTrialUpgrade(server);
				toast.message("Redirecting to checkout...");
				window.location.assign(checkoutUrl);
				return;
			}
			if (extraStorageChangedGb(error) !== null) {
				// The data disk changed: reload it so the dialog shows the new price.
				queryClient.invalidateQueries({
					exact: true,
					queryKey: queryKeys.server(server.id),
				});
			}
			toast.error(`Plan change failed: ${errorMessage(error)}`);
		},
		onSuccess: (result, { plan: next }) => {
			queryClient.setQueryData(queryKeys.server(server.id), result.server);
			queryClient.invalidateQueries({ queryKey: panelKeys.jobs(server.id) });
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			setTarget(null);
			toast.success(
				result.apply === "immediate"
					? `Switched to ${next.name}; it applies on next wake`
					: `Switching to ${next.name}…`
			);
		},
	});
	const onSelect = useCallback((next: Plan) => setTarget(next), []);
	const openConfirm = useCallback(() => setConfirming(true), []);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!mutation.isPending) {
				setConfirming(open);
			}
		},
		[mutation.isPending]
	);
	// Synchronous latch: the dialog stays clickable while it animates closed,
	// so a fast double click must not send a second plan change.
	const sending = useRef<boolean>(false);
	const confirm = useCallback(() => {
		if (sending.current || mutation.isPending) {
			return;
		}
		if (targetOption) {
			sending.current = true;
			mutation.mutate(targetOption, {
				onSettled: () => {
					sending.current = false;
				},
			});
		}
		setConfirming(false);
	}, [mutation, targetOption]);
	const clear = useCallback(() => setTarget(null), []);

	const pendingPlan = pendingServerPlan(server);
	const changeable = canChangePlanNow(server);
	const mode = planPaymentMode(server, platformMode);
	const needsCheckout = upgradeNeedsCheckout(server, platformMode);
	const changeNotice = needsCheckout ? trialUpgradeNotice : planChangeNotice;
	const extraText = planChangeExtraStorageText({
		billingMode: mode,
		extraStorage,
		option: targetOption,
	});

	return (
		<Card>
			<CardHeader>
				<CardTitle>Plan</CardTitle>
				<CardDescription>
					{planCardDescription(server, plan, extraStorage)}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 py-4">
				{!isRetiredPlan(plan) || server.trial ? null : (
					<Alert role="status">
						<Archive />
						<AlertTitle>
							{shortPlanName(plan)} is no longer offered to new servers
						</AlertTitle>
						{successor ? (
							<AlertDescription className="grid gap-2">
								<p>
									Your server keeps running on it. You can move to{" "}
									{successor.name} at no extra cost for the move; your data
									volume keeps its current size.
								</p>
								<Button
									className="justify-self-start"
									onClick={chooseSuccessor}
									size="xs"
									variant="outline"
								>
									Move to {successor.name}
								</Button>
							</AlertDescription>
						) : (
							<AlertDescription>
								<p>Your server keeps running on {plan.name}.</p>
							</AlertDescription>
						)}
					</Alert>
				)}
				<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
					{options.map((option) => (
						<PlanChoice
							billingMode={mode}
							cpu={option.plan.id === plan.id ? server.cpu : undefined}
							current={option.plan.id === plan.id}
							key={option.plan.id}
							onSelect={onSelect}
							option={option}
							recommended={isRecommendedPlan(option.plan, game)}
							selected={target?.id === option.plan.id}
						/>
					))}
				</div>
				{target ? (
					<DiffTable
						rows={planDiff(
							needsCheckout ? trialPlan(plan) : plan,
							target,
							mode,
							keepsLargerVolume,
							extraStorage?.dataDiskGb
						)}
					/>
				) : null}
				{extraText ? (
					<p className="text-[13px] text-muted-foreground">
						{extraText.sentence}
					</p>
				) : null}
				{nothingToPay(server, platformMode) ? (
					<p className="text-[13px] text-muted-foreground">
						{FREE_PRICE_LABEL}.
					</p>
				) : null}
				{changeable || pendingPlan ? null : (
					<p className="text-[13px] text-muted-foreground">
						{planChangeBlockedText(server)}
					</p>
				)}
			</CardContent>
			<CardFooter className="justify-end gap-2">
				{target ? (
					<Button onClick={clear} variant="ghost">
						Cancel
					</Button>
				) : null}
				<Button
					disabled={!(target && changeable) || mutation.isPending}
					onClick={openConfirm}
				>
					{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
					{target ? `Change to ${target.name}` : "Change plan"}
				</Button>
			</CardFooter>
			<AlertDialog onOpenChange={onOpenChange} open={confirming}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Change plan to {target?.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							{target ? changeNotice(server, target, mode) : null}
						</AlertDialogDescription>
						<ExtraStorageConfirm text={extraText} />
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction disabled={mutation.isPending} onClick={confirm}>
							{needsCheckout ? "Continue to checkout" : "Change plan"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
