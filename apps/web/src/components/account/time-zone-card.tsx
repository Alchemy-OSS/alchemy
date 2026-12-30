"use client";

import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";

import { useNow } from "@/components/panel/schedules/next-runs";
import { TimeZonePicker } from "@/components/panel/schedules/time-zone-picker";
import { SkeletonOf } from "@/components/skullet";
import { firstLoadFailed } from "@/lib/account-load";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/panel/format";
import { queryKeys } from "@/lib/query-keys";
import { useAccount } from "@/lib/use-billing";
import {
	saveTimeZoneChoice,
	useDetectedTimeZone,
} from "@/lib/viewer-time-zone";

import { LoadFailure } from "./load-failure";
import { SAMPLE_ACCOUNT } from "./skeleton-samples";

function ZoneField({ choice }: { choice: string | null }) {
	const queryClient = useQueryClient();
	const detected = useDetectedTimeZone();
	const now = useNow();
	const save = useMutation({
		mutationFn: (timeZone: string | null) => api.account.update({ timeZone }),
		onError: (error) =>
			toast.error(`Could not save the time zone: ${errorMessage(error)}`),
		onSuccess: (account) => {
			queryClient.setQueryData(queryKeys.account, account);
			saveTimeZoneChoice(account.timeZone ?? null);
			toast.success("Time zone saved");
		},
	});
	const { mutate } = save;
	const pick = useCallback((picked: string) => mutate(picked), [mutate]);
	const pickAuto = useCallback(() => mutate(null), [mutate]);
	// The new choice shows while it is being saved.
	const shown = save.isPending ? save.variables : choice;
	const zone = shown ?? detected;
	return (
		<div className="grid max-w-sm gap-2">
			<TimeZonePicker
				auto={{ onPick: pickAuto, selected: shown === null, zone: detected }}
				disabled={save.isPending}
				label="Show times in"
				onChange={pick}
				value={zone}
			/>
			<p className="text-muted-foreground text-sm">
				It is now {formatDateTime(now, zone)} there.
			</p>
		</div>
	);
}

/** Account → Preferences → Time zone: Auto (the browser's), or one picked by hand. */
export function TimeZoneCard() {
	const account = useAccount();
	const { refetch } = account;
	const onRetry = useCallback(() => {
		refetch();
	}, [refetch]);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Time zone</CardTitle>
				<CardDescription>
					Dates and times across Alchemy use this zone. Auto follows your
					browser, so it changes by itself when you travel. Schedules keep the
					zone they were made in.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{firstLoadFailed(account) ? (
					<LoadFailure
						busy={account.isFetching}
						error={account.error}
						onRetry={onRetry}
						title="Couldn't load your time zone"
					/>
				) : (
					<SkeletonOf
						data={account.data}
						id="account-time-zone"
						label="Loading your time zone"
						sample={SAMPLE_ACCOUNT}
					>
						{(value) => <ZoneField choice={value.timeZone ?? null} />}
					</SkeletonOf>
				)}
			</CardContent>
		</Card>
	);
}
