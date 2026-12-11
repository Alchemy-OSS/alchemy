"use client";

import type { MetricsInsights } from "@alchemy/shared/metrics";
import { PLANS } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Loader2 } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatMemory } from "@/lib/format";
import {
	formatHour,
	hasQuietHoursSchedules,
	missingQuietHoursSchedules,
} from "@/lib/panel/metrics";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";

function UpgradeSuggestion({
	upgrade,
}: {
	upgrade: NonNullable<MetricsInsights["upgrade"]>;
}) {
	const { basePath, can, plan } = usePanel();
	const target = PLANS[upgrade.suggestedPlanId];
	const hours = Math.round(upgrade.minutesAbove / 60);
	return (
		<Card size="sm">
			<CardHeader>
				<CardTitle>Running out of memory</CardTitle>
				<CardDescription>
					Memory was above 90% for about {hours} hour{hours === 1 ? "" : "s"} in
					the last day. {target.name} gives the game{" "}
					{formatMemory(target.memoryMb - plan.memoryMb)} more.
				</CardDescription>
				{can("billing") ? (
					<CardAction>
						<Button
							nativeButton={false}
							render={<Link href={`${basePath}/settings` as Route} />}
							size="sm"
							variant="outline"
						>
							Upgrade <ArrowUpRight />
						</Button>
					</CardAction>
				) : null}
			</CardHeader>
		</Card>
	);
}

function HibernateSuggestion({
	window,
}: {
	window: NonNullable<MetricsInsights["hibernateSchedule"]>;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const schedules = useQuery({
		queryFn: () => api.schedules.list(server.id),
		queryKey: panelKeys.schedules(server.id),
		staleTime: 60_000,
	});
	const create = useMutation({
		mutationFn: async () => {
			// Only what is missing, so a retry after a partial failure finishes
			// the pair instead of duplicating the first schedule.
			const missing = missingQuietHoursSchedules(
				window,
				schedules.data?.schedules
			);
			await Promise.all(
				missing.map((input) => api.schedules.create(server.id, input))
			);
		},
		onError: (error) =>
			toast.error(`Could not create the schedules: ${errorMessage(error)}`),
		onSettled: () =>
			queryClient.invalidateQueries({
				queryKey: panelKeys.schedules(server.id),
			}),
		onSuccess: () => toast.success("Quiet hours schedules created"),
	});
	const onCreate = useCallback(() => create.mutate(), [create]);
	if (!schedules.data || hasQuietHoursSchedules(schedules.data.schedules)) {
		return null;
	}
	const partial =
		missingQuietHoursSchedules(window, schedules.data.schedules).length === 1;
	return (
		<Card size="sm">
			<CardHeader>
				<CardTitle>
					Nobody plays {formatHour(window.startHour)}–
					{formatHour(window.endHour)}
				</CardTitle>
				<CardDescription>
					{partial
						? "One of the two quiet hours schedules is missing."
						: `Sleep for those ${window.hours} hours every day (${window.timezone}).`}
				</CardDescription>
				<CardAction>
					<Button
						disabled={create.isPending}
						onClick={onCreate}
						size="sm"
						variant="outline"
					>
						{create.isPending ? <Loader2 className="animate-spin" /> : null}
						{partial ? "Finish setup" : "Create schedule"}
					</Button>
				</CardAction>
			</CardHeader>
		</Card>
	);
}

/** Suggestions drawn from the metrics: a bigger plan, or sleep in quiet hours. */
export function MetricsInsightCards({
	insights,
}: {
	insights: MetricsInsights;
}) {
	const { can, server } = usePanel();
	// Complimentary servers keep their size: no upgrade to suggest.
	const upgrade = server.complimentary ? null : insights.upgrade;
	const quiet = can("schedules") ? insights.hibernateSchedule : null;
	if (!(upgrade || quiet)) {
		return null;
	}
	return (
		<div className="grid gap-4 md:grid-cols-2">
			{upgrade ? <UpgradeSuggestion upgrade={upgrade} /> : null}
			{quiet ? <HibernateSuggestion window={quiet} /> : null}
		</div>
	);
}
