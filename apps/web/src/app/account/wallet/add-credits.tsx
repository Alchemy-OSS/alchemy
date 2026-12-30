"use client";

import type { CreditPackDto } from "@alchemy/shared/credits-top-up";
import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { errorMessage } from "@/lib/errors";

import { PackChoice } from "./pack-choice";
import { useCreditPacks, walletApi } from "./wallet-api";

/** Choose a pack, then pay on Polar's checkout page. */
function AddCreditsDialog({
	onOpenChange,
	open,
	packs,
}: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
	packs: readonly CreditPackDto[];
}) {
	const [chosen, setChosen] = useState<string | null>(null);
	const packId = chosen ?? packs[0]?.id ?? "";
	const checkout = useMutation({
		mutationFn: walletApi.checkout,
		onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl),
	});
	// Stays busy after the answer: the browser is leaving for the checkout.
	const busy = checkout.isPending || checkout.isSuccess;
	const { mutate, reset } = checkout;
	// Back from the checkout page (back-forward cache): the form is live again.
	useEffect(() => {
		const onShow = (event: PageTransitionEvent) => {
			if (event.persisted) {
				reset();
			}
		};
		window.addEventListener("pageshow", onShow);
		return () => window.removeEventListener("pageshow", onShow);
	}, [reset]);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			mutate({ packId });
		},
		[mutate, packId]
	);
	const onCancel = useCallback(() => onOpenChange(false), [onOpenChange]);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<form className="grid gap-5" onSubmit={onSubmit}>
					<DialogHeader>
						<DialogTitle>Add credits</DialogTitle>
						<DialogDescription>
							You pay once, on Polar's checkout page. One credit is one US cent.
							Local tax is added at checkout.
						</DialogDescription>
					</DialogHeader>
					<PackChoice
						label="Credits to add"
						onChange={setChosen}
						packs={packs}
						value={packId}
					/>
					{checkout.isError ? (
						<p className="text-destructive text-sm" role="alert">
							{errorMessage(checkout.error)}
						</p>
					) : null}
					<DialogFooter>
						<Button onClick={onCancel} type="button" variant="outline">
							Cancel
						</Button>
						<Button disabled={busy} type="submit">
							{busy ? <Loader2 className="animate-spin" /> : null}
							Continue to checkout
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** "Add credits"; nothing while no pack is on sale here. */
export function AddCreditsButton() {
	const packs = useCreditPacks().data?.packs ?? [];
	const [open, setOpen] = useState(false);
	const onOpen = useCallback(() => setOpen(true), []);
	if (packs.length === 0) {
		return null;
	}
	return (
		<>
			<Button onClick={onOpen} size="sm">
				<Plus />
				Add credits
			</Button>
			<AddCreditsDialog onOpenChange={setOpen} open={open} packs={packs} />
		</>
	);
}
