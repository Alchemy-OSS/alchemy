"use client";

import { hasStaticIp, staticIpRestartQueued } from "@alchemy/shared/api";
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
	CardAction,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { PriceTag } from "@/components/price-tag";
import { StaticIpCheckoutButton } from "@/components/static-ip-checkout-button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { trialUpgradeCheckoutUrl } from "@/lib/panel/plan-change";
import { queryKeys } from "@/lib/query-keys";
import {
	gameWakesOnConnect,
	staticIpBillingNote,
	staticIpChangeRestarts,
	staticIpCheckoutPending,
	staticIpDescriptionFor,
	staticIpPriceLabel,
	withoutStaticIpNoteFor,
} from "@/lib/static-ip";
import { useFeatures } from "@/lib/use-billing";

import { usePanel } from "../panel-context";

/**
 * The card's own wording: "sleep" and "wake", and what a static IP is for
 * (the shared strings in `@/lib/static-ip` still say "hibernation").
 */
const WHAT_IT_IS =
	"A static IP is an address that never changes. Your server keeps it after every sleep, and players can wake the server just by joining.";
const WITHOUT_IT =
	"Without it the address may change each time the server wakes, and players cannot wake it by joining.";
const CHECKOUT_PENDING =
	"You chose the static IP add-on, but its checkout isn't paid yet. Until it is, the address can change and players cannot wake the server by joining.";

/** The card's description. More games: no wake promise for a game that cannot wake by joining. */
function cardDescription(
	game: Parameters<typeof gameWakesOnConnect>[0],
	pending: boolean,
	enabled: boolean
): string {
	const wakes = gameWakesOnConnect(game);
	const whatItIs = wakes ? WHAT_IT_IS : staticIpDescriptionFor(game);
	if (pending) {
		return `${whatItIs} ${CHECKOUT_PENDING}`;
	}
	if (!enabled) {
		return `${whatItIs} ${wakes ? WITHOUT_IT : withoutStaticIpNoteFor(game)}`;
	}
	return whatItIs;
}

/** Confirmation text for turning the add-on on or off. */
function confirmText(input: {
	billingNote: string;
	enable: boolean;
	restarts: boolean;
}): string {
	const restart = input.restarts
		? "The server restarts to apply this. Players are disconnected for a few minutes. "
		: "";
	if (input.enable) {
		return `${restart}Your server moves to a new address once. After that the address stays the same, also after it sleeps. ${input.billingNote}`;
	}
	return `${restart}The server gets a new address. After that the address may change each time it wakes, and players can no longer wake it by joining.`;
}

/**
 * Settings → Static IP (v5 B2): the add-on that keeps the address across
 * sleep and lets players wake the server by joining. Needs `settings` and `billing`;
 * not offered for free trials (upgrade first) or by older APIs.
 */
export function StaticIpCard() {
	const { server, can, game } = usePanel();
	const features = useFeatures();
	const queryClient = useQueryClient();
	const [confirming, setConfirming] = useState(false);
	const enabled = hasStaticIp(server);
	const mutation = useMutation({
		mutationFn: (staticIp: boolean) =>
			api.updateServer(server.id, { staticIp }),
		onError: (error) => {
			const checkoutUrl = trialUpgradeCheckoutUrl(error);
			if (checkoutUrl) {
				toast.message("Redirecting to checkout…");
				window.location.assign(checkoutUrl);
				return;
			}
			toast.error(`Could not change the static IP: ${errorMessage(error)}`);
		},
		onSuccess: (next, staticIp) => {
			queryClient.setQueryData(queryKeys.server(server.id), next);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			const restart = staticIpRestartQueued(next)
				? " It restarts to apply the change."
				: "";
			toast.success(
				staticIp
					? `Static IP added. The server is moving to its new address.${restart}`
					: `Static IP removed. The server is moving to a new address.${restart}`
			);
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
	const offered =
		server.staticIp !== undefined &&
		!server.trial &&
		features.staticIpAddon === true &&
		can("settings") &&
		can("billing");
	if (!offered) {
		return null;
	}
	const { mode } = server.billing;
	const billingNote = staticIpBillingNote(mode).replace(
		"running or hibernated",
		"running or asleep"
	);
	const pending = !enabled && staticIpCheckoutPending(server);
	let badgeLabel = "Off";
	if (enabled) {
		badgeLabel = "On";
	} else if (pending) {
		badgeLabel = "Checkout pending";
	}
	const description = cardDescription(game, pending, enabled);
	return (
		<Card>
			<CardHeader>
				<CardTitle>Static IP</CardTitle>
				<CardDescription>{description}</CardDescription>
				<CardAction>
					<Badge variant={enabled ? "secondary" : "outline"}>
						{badgeLabel}
					</Badge>
				</CardAction>
			</CardHeader>
			<CardFooter className="flex-wrap justify-between gap-3">
				<PriceTag className="text-[13px]" free={mode === "free"}>
					{staticIpPriceLabel(mode)}{" "}
					<span className="text-muted-foreground">{billingNote}</span>
				</PriceTag>
				{pending ? (
					<StaticIpCheckoutButton
						disabled={server.status === "deleting"}
						serverId={server.id}
					/>
				) : (
					<Button
						disabled={mutation.isPending || server.status === "deleting"}
						onClick={openConfirm}
						variant={enabled ? "outline" : "default"}
					>
						{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
						{enabled ? "Remove static IP" : "Add static IP"}
					</Button>
				)}
			</CardFooter>
			<AlertDialog onOpenChange={onOpenChange} open={confirming}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{enabled ? "Remove the static IP?" : "Add a static IP?"}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirmText({
								billingNote,
								enable: !enabled,
								restarts: staticIpChangeRestarts(server),
							})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={confirm}
							variant={enabled ? "destructive" : "default"}
						>
							{enabled ? "Remove static IP" : "Add static IP"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
