"use client";

import { openLocationList } from "@alchemy/shared/open-locations";
import type { LocationId } from "@alchemy/shared/plans";
import { SIGNUPS_PAUSED_MESSAGE } from "@alchemy/shared/signups-paused";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useId, useState } from "react";

import { WaitlistForm } from "@/components/waitlist-form";
import { useLivePrices } from "@/lib/use-billing";

import { AUTH_LINK, AuthShell } from "./auth-shell";

/** The waitlist's done text for a closed sign-up. */
export const SIGNUPS_WAITLIST_DONE =
	"You're on the list. We'll email you when sign-ups open.";

/**
 * `/signup` while sign-ups are paused (`features.signupsPaused`): one line
 * that says so and the waitlist form in place of the sign-up form. The
 * region list appears only when more than one region is open.
 */
export function SignupsPaused({ signInHref }: { signInHref: Route }) {
	const id = useId();
	// Re-renders when the catalog installs the open regions.
	const { openLocations } = useLivePrices();
	const regions = openLocationList();
	const [picked, setPicked] = useState<LocationId | null>(null);
	const location =
		picked && openLocations.includes(picked) ? picked : regions[0]?.id;
	const onRegion = useCallback((value: string | null) => {
		if (value) {
			setPicked(value as LocationId);
		}
	}, []);
	const cityOf = useCallback(
		(value: string | null) =>
			regions.find((region) => region.id === value)?.city ?? "",
		[regions]
	);
	return (
		<AuthShell
			description={SIGNUPS_PAUSED_MESSAGE}
			footer={
				<>
					Already have an account?{" "}
					<Link className={AUTH_LINK} href={signInHref}>
						Sign in
					</Link>
				</>
			}
			title="Join the waitlist"
		>
			<div className="grid gap-5">
				{regions.length > 1 ? (
					<div className="grid gap-1.5">
						<Label htmlFor={id}>Region you would play in</Label>
						<Select onValueChange={onRegion} value={location ?? null}>
							<SelectTrigger className="w-full" id={id}>
								<SelectValue>{cityOf}</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{regions.map((region) => (
									<SelectItem key={region.id} value={region.id}>
										{region.city}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				) : null}
				{location ? (
					<WaitlistForm
						doneText={SIGNUPS_WAITLIST_DONE}
						location={location}
						reason="signups_paused"
						title="Get an email when sign-ups open"
					/>
				) : null}
			</div>
		</AuthShell>
	);
}
