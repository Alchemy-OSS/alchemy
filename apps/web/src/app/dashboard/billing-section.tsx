"use client";

import { Button } from "@alchemy/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/errors";
import { usePageRestored } from "@/lib/use-page-restored";

async function fetchCustomerState() {
	const { data, error } = await authClient.customer.state();
	if (error) {
		throw new Error(error.message ?? "Billing unavailable");
	}
	return data;
}

function billingDescription(
	state: "pending" | "error" | "success",
	subscriptionCount: number
): string {
	if (state === "pending") {
		return "Loading billing details…";
	}
	if (state === "error") {
		return "Billing details are unavailable right now.";
	}
	if (subscriptionCount > 0) {
		return `${subscriptionCount} active subscription${subscriptionCount === 1 ? "" : "s"}. Invoices and payment methods are in the billing portal.`;
	}
	return "No active subscriptions.";
}

export function BillingSection() {
	const customer = useQuery({
		queryFn: fetchCustomerState,
		queryKey: ["billing", "customer-state"],
		retry: false,
		staleTime: 60_000,
	});
	const [opening, setOpening] = useState(false);
	const subscriptions = customer.data?.activeSubscriptions ?? [];

	// Success navigates to the portal: stay disabled until the page has left.
	// Back shows this page as it was left, so that frees the button (#271).
	const release = useCallback(() => setOpening(false), []);
	usePageRestored(release);
	const openPortal = useCallback(async () => {
		setOpening(true);
		try {
			const { error } = await authClient.customer.portal();
			if (error) {
				setOpening(false);
				toast.error(error.message ?? "Could not open the billing portal");
			}
		} catch (error) {
			setOpening(false);
			toast.error(errorMessage(error, "Could not open the billing portal"));
		}
	}, []);

	return (
		<section
			aria-labelledby="billing-heading"
			className="mt-16 flex flex-col justify-between gap-4 rounded-xl bg-card px-5 py-4 sm:flex-row sm:items-center"
		>
			<div>
				<h2 className="font-medium text-sm" id="billing-heading">
					Billing
				</h2>
				<p className="mt-0.5 text-[13px] text-muted-foreground">
					{billingDescription(customer.status, subscriptions.length)}
				</p>
			</div>
			<Button
				disabled={opening}
				onClick={openPortal}
				size="sm"
				variant="outline"
			>
				Open billing portal
			</Button>
		</section>
	);
}
