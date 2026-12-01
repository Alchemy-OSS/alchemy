"use client";

import {
	ADDONS,
	type AddonDefinition,
	type ServerAddonDto,
} from "@alchemy/shared/addons";
import { formatCents } from "@alchemy/shared/plans";
import {
	isAddonPaused,
	SALE_PAUSED_LABEL,
	salePausedMessage,
} from "@alchemy/shared/sale-pauses";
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
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { PriceTag } from "@/components/price-tag";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatRate } from "@/lib/format";
import { trialUpgradeCheckoutUrl } from "@/lib/panel/plan-change";
import type { BillingMode } from "@/lib/plans-view";
import { queryKeys } from "@/lib/query-keys";
import { useFeatures, useLivePrices } from "@/lib/use-billing";

import { usePanel } from "../panel-context";
import { ADDON_PRESENTERS, type AddonPresenter } from "./addon-presenters";

/** Price of an add-on in a billing mode ("+$4.99/mo", "+$0.007/h"). */
function addonPriceLabel(addon: AddonDefinition, mode: BillingMode): string {
	if (mode === "usage") {
		return `+${formatRate(addon.priceHourlyCents)}/h`;
	}
	return `+${formatCents(addon.priceMonthlyCents)}/mo`;
}

interface AddonRowState {
	on: boolean;
	pending: boolean;
}

/** One add-on: name, sentence, state, price and its switch. */
function AddonRow({
	addon,
	presenter,
	state,
}: {
	addon: AddonDefinition;
	presenter: AddonPresenter;
	state: AddonRowState;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const [confirming, setConfirming] = useState(false);
	const enabled = state.on;
	// The price watch paused new sales of the add-on: it cannot be turned on
	// (a server that has it keeps it).
	const { salePauses } = useLivePrices();
	const paused = !enabled && isAddonPaused(salePauses, addon.id);
	const mutation = useMutation({
		// The add-on routes when the API sends `addons`, PATCH on older APIs.
		mutationFn: (on: boolean) =>
			server.addons
				? api.setAddon(server.id, addon.id, on)
				: api.updateServer(server.id, presenter.legacyPatch(on)),
		onError: (error) => {
			const checkoutUrl = trialUpgradeCheckoutUrl(error);
			if (checkoutUrl) {
				toast.message("Redirecting to checkout…");
				window.location.assign(checkoutUrl);
				return;
			}
			toast.error(`${presenter.errorPrefix}: ${errorMessage(error)}`);
		},
		onSuccess: (next, on) => {
			queryClient.setQueryData(queryKeys.server(server.id), next);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(presenter.successText(on, next));
		},
	});
	const openConfirm = useCallback(() => setConfirming(true), []);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!mutation.isPending) {
				setConfirming(open);
			}
		},
		[mutation.isPending]
	);
	const confirm = useCallback(() => {
		mutation.mutate(!enabled);
		setConfirming(false);
	}, [enabled, mutation]);
	const { mode } = server.billing;
	const billingNote = presenter.billingNote(mode);
	const pending = !enabled && state.pending;
	let badgeLabel = "Off";
	if (enabled) {
		badgeLabel = "On";
	} else if (pending) {
		badgeLabel = "Checkout pending";
	} else if (paused) {
		badgeLabel = SALE_PAUSED_LABEL;
	}
	const { description: sentence } = addon;
	let description = sentence;
	if (pending) {
		description = `${sentence} ${presenter.pendingNote}`;
	} else if (paused) {
		description = salePausedMessage(addon.name);
	} else if (!enabled) {
		description = `${sentence} ${presenter.offNote}`;
	}
	const { CheckoutButton } = presenter;
	return (
		<div
			className="grid scroll-mt-32 gap-3 border-t pt-4 first:border-t-0 first:pt-0"
			id={presenter.anchor}
		>
			<div className="flex items-start justify-between gap-3">
				<div className="grid gap-1">
					<p className="font-medium text-sm">{addon.name}</p>
					<p className="text-muted-foreground text-sm">{description}</p>
				</div>
				<Badge variant={enabled ? "secondary" : "outline"}>{badgeLabel}</Badge>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<PriceTag className="text-[13px]" free={mode === "free"}>
					{addonPriceLabel(addon, mode)}{" "}
					<span className="text-muted-foreground">{billingNote}</span>
				</PriceTag>
				{pending ? (
					<CheckoutButton
						disabled={server.status === "deleting"}
						serverId={server.id}
					/>
				) : (
					<Button
						disabled={
							mutation.isPending || server.status === "deleting" || paused
						}
						onClick={openConfirm}
						variant={enabled ? "outline" : "default"}
					>
						{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
						{presenter.actionLabel(!enabled)}
					</Button>
				)}
			</div>
			<AlertDialog onOpenChange={onOpenChange} open={confirming}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{presenter.confirmTitle(!enabled)}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{presenter.confirmText({
								billingNote,
								enable: !enabled,
								server,
							})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={confirm}
							variant={enabled ? "destructive" : "default"}
						>
							{presenter.actionLabel(!enabled)}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/**
 * Settings → Add-ons: every add-on of the catalog this server can have
 * (v5 B2 Static IP is the first). Switching one needs `settings` and the
 * add-on's own permission (`billing`); free trials and older APIs that do
 * not sell an add-on do not list it. Hidden when none is listed.
 */
export function AddonsCard() {
	const { server, can } = usePanel();
	const features = useFeatures();
	if (!can("settings")) {
		return null;
	}
	const byId = new Map<string, ServerAddonDto>(
		(server.addons ?? []).map((entry) => [entry.id, entry])
	);
	const rows = ADDONS.flatMap((addon) => {
		const presenter = ADDON_PRESENTERS[addon.id];
		if (!can(addon.permission)) {
			return [];
		}
		// `GameServerDto.addons` from the API; older APIs: the add-on's own rule.
		const entry = server.addons ? byId.get(addon.id) : undefined;
		const available = server.addons
			? entry?.available === true
			: presenter.legacyAvailable(server, features);
		if (!available) {
			return [];
		}
		const state: AddonRowState = entry
			? { on: entry.on, pending: entry.pending }
			: {
					on: presenter.legacyOn(server),
					pending: presenter.legacyPending(server),
				};
		return [{ addon, presenter, state }];
	});
	if (rows.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Add-ons</CardTitle>
			</CardHeader>
			<CardContent className="grid gap-4 py-4">
				{rows.map(({ addon, presenter, state }) => (
					<AddonRow
						addon={addon}
						key={addon.id}
						presenter={presenter}
						state={state}
					/>
				))}
			</CardContent>
		</Card>
	);
}
