"use client";

import {
	PRIORITY_SUPPORT_ADDON_ID,
	PRIORITY_SUPPORT_PROMISE,
	type PrioritySupportDto,
	type PrioritySupportPayWith,
} from "@alchemy/shared/priority-support";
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
import { Loader2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	addonCatalogEntries,
	addonCreditsText,
	addonPriceText,
} from "@/lib/panel/addons-catalog";
import { canSwitchOn, prioritySupportStatusText } from "@/lib/priority-support";
import { queryKeys } from "@/lib/query-keys";
import { useCatalog } from "@/lib/use-billing";
import { usePrioritySupport } from "@/lib/use-priority-support";
import { useViewerTimeZone } from "@/lib/viewer-time-zone";

import { SAMPLE_PRIORITY_SUPPORT } from "./skeleton-samples";

/** "$9.99 a month or 999 credits a month", from the catalog answer. */
function usePriceText(): string | null {
	const catalog = useCatalog();
	if (!catalog.data) {
		return null;
	}
	const entry = addonCatalogEntries(
		catalog.data as Parameters<typeof addonCatalogEntries>[0]
	).find((item) => item.id === PRIORITY_SUPPORT_ADDON_ID);
	if (!entry) {
		return null;
	}
	return [addonPriceText(entry), addonCreditsText(entry)]
		.filter(Boolean)
		.join(" or ");
}

function SwitchOffButton({
	onConfirm,
	pending,
	state,
}: {
	onConfirm: () => void;
	pending: boolean;
	state: PrioritySupportDto;
}) {
	const [open, setOpen] = useState(false);
	// Only the first click counts: the dialog stays clickable while it closes.
	const confirm = useCallback(() => {
		if (!open || pending) {
			return;
		}
		setOpen(false);
		onConfirm();
	}, [onConfirm, open, pending]);
	const ask = useCallback(() => setOpen(true), []);
	return (
		<AlertDialog onOpenChange={setOpen} open={open}>
			<Button disabled={pending} onClick={ask} size="sm" variant="outline">
				Switch off
			</Button>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Switch off priority support?</AlertDialogTitle>
					<AlertDialogDescription>
						{state.payWith === "credits"
							? "Nothing more is charged. Your requests stay marked priority until the month you already paid for ends."
							: "Your requests are no longer marked priority."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Keep it</AlertDialogCancel>
					<AlertDialogAction disabled={pending} onClick={confirm}>
						Switch off
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** Account > Add-ons: the Priority support row (add-ons wave). */
export function PrioritySupportCard() {
	const timeZone = useViewerTimeZone();
	const queryClient = useQueryClient();
	const state = usePrioritySupport();
	const price = usePriceText();
	const saved = useCallback(
		(data: PrioritySupportDto) =>
			queryClient.setQueryData(queryKeys.prioritySupport, data),
		[queryClient]
	);
	const enable = useMutation({
		mutationFn: (payWith: PrioritySupportPayWith) =>
			api.account.enablePrioritySupport({ payWith }),
		onError: (error) => toast.error(errorMessage(error)),
		onSuccess: (data) => {
			saved(data);
			toast.success("Priority support is on.");
		},
	});
	const disable = useMutation({
		mutationFn: api.account.disablePrioritySupport,
		onError: (error) => toast.error(errorMessage(error)),
		onSuccess: (data) => {
			saved(data);
			toast.success("Priority support is off.");
		},
	});
	const pending = enable.isPending || disable.isPending;
	const { mutate: switchOn } = enable;
	const { mutate: switchOff } = disable;
	const payWithPlan = useCallback(() => switchOn("plan"), [switchOn]);
	const payWithCredits = useCallback(() => switchOn("credits"), [switchOn]);
	const onDisable = useCallback(() => switchOff(), [switchOff]);

	return (
		<Card id="priority-support">
			<CardHeader>
				<CardTitle>Priority support</CardTitle>
				<CardDescription>
					{PRIORITY_SUPPORT_PROMISE} It covers every server on your account.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-1 text-sm">
				{price ? <p className="text-muted-foreground">{price}</p> : null}
				{state.isError ? (
					<p className="text-muted-foreground">
						Priority support could not be loaded. Try again later.
					</p>
				) : (
					<SkeletonOf
						data={state.data}
						id="account-priority-support"
						label="Loading priority support"
						sample={SAMPLE_PRIORITY_SUPPORT}
					>
						{(value) => <p>{prioritySupportStatusText(value, timeZone)}</p>}
					</SkeletonOf>
				)}
			</CardContent>
			{state.data && (canSwitchOn(state.data) || state.data.on) ? (
				<CardFooter className="flex flex-wrap gap-2">
					{pending ? (
						<Loader2 aria-hidden className="size-4 animate-spin" />
					) : null}
					{canSwitchOn(state.data) ? (
						<>
							<Button disabled={pending} onClick={payWithPlan} size="sm">
								Pay with my plan
							</Button>
							<Button
								disabled={pending}
								onClick={payWithCredits}
								size="sm"
								variant="outline"
							>
								Pay with credits
							</Button>
						</>
					) : (
						<SwitchOffButton
							onConfirm={onDisable}
							pending={pending}
							state={state.data}
						/>
					)}
				</CardFooter>
			) : null}
		</Card>
	);
}
