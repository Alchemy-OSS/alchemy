"use client";

import { formatCents } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import { Loader2, Sunrise } from "lucide-react";
import { type ReactNode, useCallback } from "react";
import { LogoMark } from "@/components/logo";
import { READY_IN } from "@/lib/copy";
import { SERVER_PAUSED_TEXT, startsPausedFor } from "@/lib/starts-paused-view";
import { keepsAddress } from "@/lib/static-ip";
import { trialHoursUsedUp } from "@/lib/trial";
import {
	useBillingEnabled,
	useFeatures,
	useWakerAvailable,
} from "@/lib/use-billing";

import { usePanel } from "./panel-context";
import { ScreenFrame } from "./screen-frame";
import { usePanelActions } from "./use-panel-actions";

/**
 * A sleeping server: Wake, or the pause sentence in its place while starts
 * are paused (the API refuses a wake then, and the waker wakes nothing).
 */
export function HibernatedScreen() {
	const { server, plan, can } = usePanel();
	const billingEnabled = useBillingEnabled();
	const wakerAvailable = useWakerAvailable(server.location);
	const exhausted = trialHoursUsedUp(server);
	const paused = startsPausedFor(useFeatures(), server);
	const autoWake =
		wakerAvailable &&
		(server.autoWake?.enabled ?? false) &&
		!exhausted &&
		!paused;
	const { wake, wakePending } = usePanelActions(server);
	const onWake = useCallback(() => wake.mutate(), [wake]);
	const waking = server.status === "waking";
	const hibernating = server.status === "hibernating";
	let title = "Your server is asleep";
	if (waking) {
		title = "Waking up…";
	} else if (hibernating) {
		title = "Going to sleep…";
	}
	let actions: ReactNode = null;
	if (waking || hibernating) {
		actions = (
			<Button disabled size="lg" variant="outline">
				<Loader2 className="animate-spin" />
				{waking ? "Starting up" : "Saving and turning off"}
			</Button>
		);
	} else if (paused) {
		actions = (
			<p className="max-w-md text-foreground text-sm">{SERVER_PAUSED_TEXT}</p>
		);
	} else if (can("power")) {
		actions = (
			<Button
				disabled={wakePending || exhausted}
				onClick={onWake}
				size="lg"
				title={exhausted ? "Free hours used up: upgrade to wake" : undefined}
			>
				{wakePending ? <Loader2 className="animate-spin" /> : <Sunrise />}
				Wake server
			</Button>
		);
	}
	return (
		<ScreenFrame
			actions={actions}
			icon={<LogoMark asleep className="size-10" />}
			title={title}
			tone="info"
		>
			<p>
				Your world is saved. Waking takes {READY_IN}
				{keepsAddress(server)
					? " and keeps the same address."
					: "; the address may change."}
				{billingEnabled
					? ` While asleep you only pay for storage (${formatCents(plan.priceHibernatedHourlyCents * 730)}/mo).`
					: null}
			</p>
			{exhausted ? (
				<p className="mt-2 text-foreground">
					Free hours used up. Upgrade the plan in Settings to wake it.
				</p>
			) : null}
			{autoWake && !waking ? (
				<p className="mt-2">Wakes automatically when a player joins.</p>
			) : null}
		</ScreenFrame>
	);
}
