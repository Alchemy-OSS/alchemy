"use client";

import { Button } from "@alchemy/ui/components/button";
import { CreditCard, Loader2 } from "lucide-react";
import { useCallback } from "react";

import { useCompleteCheckout } from "@/lib/use-checkout";

import { usePanel } from "./panel-context";

/** Opens the checkout of a server that waits for a payment (needs "billing"). */
export function CompletePaymentButton() {
	const { server } = usePanel();
	const checkout = useCompleteCheckout(server.id);
	const onCheckout = useCallback(() => checkout.mutate(), [checkout]);
	return (
		<Button disabled={checkout.isPending} onClick={onCheckout}>
			{checkout.isPending ? (
				<Loader2 className="animate-spin" />
			) : (
				<CreditCard />
			)}
			Complete payment
		</Button>
	);
}
