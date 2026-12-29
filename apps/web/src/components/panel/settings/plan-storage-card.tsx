"use client";

import type { PlanStorageDto } from "@alchemy/shared/plan-storage";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { useCallback, useState } from "react";

import { errorMessage } from "@/lib/errors";
import {
	canRetryResize,
	canReview,
	PLAN_STORAGE_RELEASED,
	planStorageKey,
	showPlanStorage,
	startGb,
	stepDown,
	stepUp,
	storageNotice,
	storageSummary,
} from "@/lib/panel/plan-storage";
import { planStorageApi } from "@/lib/panel/plan-storage-api";

import { usePanel } from "../panel-context";
import { PlanStorageReview } from "./plan-storage-review";

/**
 * Extra storage of a server on a monthly plan (#82), owner only. Nothing
 * renders or loads while it is off sale (`PLAN_STORAGE_RELEASED`).
 */
export function PlanStorageCard() {
	const { isOwner, server } = usePanel();
	const enabled = PLAN_STORAGE_RELEASED && isOwner;
	const query = useQuery({
		enabled,
		queryFn: () => planStorageApi.get(server.id),
		queryKey: planStorageKey(server.id),
		retry: false,
	});
	const { refetch } = query;
	const retry = useCallback(() => refetch(), [refetch]);
	if (!enabled) {
		return null;
	}
	if (query.isError) {
		return (
			<Card>
				<CardHeader>
					<CardTitle>Extra storage</CardTitle>
				</CardHeader>
				<CardContent className="grid justify-items-start gap-3 text-sm">
					<p className="text-destructive" role="alert">
						Could not load the extra storage of this server:{" "}
						{errorMessage(query.error)}
					</p>
					<Button onClick={retry} size="sm" variant="outline">
						Try again
					</Button>
				</CardContent>
			</Card>
		);
	}
	if (!(query.data && showPlanStorage(query.data))) {
		return null;
	}
	const { data: dto } = query;
	return (
		<Card>
			<CardHeader>
				<CardTitle>Extra storage</CardTitle>
				<CardDescription>
					A larger disk for this server, billed every month. A disk can grow but
					never shrink.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{/* Remounts with the new amount once a change is applied. */}
				<StorageAmount dto={dto} key={`${dto.gb}:${dto.minGb}`} />
			</CardContent>
		</Card>
	);
}

function StorageAmount({ dto }: { dto: PlanStorageDto }) {
	const [draft, setDraft] = useState(() => startGb(dto));
	const [reviewing, setReviewing] = useState(false);
	const down = useCallback(
		() => setDraft((value) => stepDown(dto, value)),
		[dto]
	);
	const up = useCallback(() => setDraft((value) => stepUp(dto, value)), [dto]);
	const review = useCallback(() => setReviewing(true), []);
	const onDone = useCallback(() => setReviewing(false), []);
	const notice = storageNotice(dto);
	const retries = canRetryResize(dto) && draft === dto.gb;
	return (
		<div className="grid gap-3">
			{notice ? (
				<p className="rounded-md border px-3 py-2 text-sm">{notice}</p>
			) : null}
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="grid gap-0.5">
					<p className="font-medium text-sm">{dto.gb} GB of extra storage</p>
					<p className="text-muted-foreground text-xs">{storageSummary(dto)}</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						aria-label="Less extra storage"
						disabled={draft <= dto.minGb}
						onClick={down}
						size="icon-sm"
						variant="outline"
					>
						<Minus />
					</Button>
					<span aria-live="polite" className="min-w-14 text-center text-sm">
						{draft} GB
					</span>
					<Button
						aria-label="More extra storage"
						disabled={!dto.available || stepUp(dto, draft) === draft}
						onClick={up}
						size="icon-sm"
						variant="outline"
					>
						<Plus />
					</Button>
					<Button
						disabled={!(canReview(dto, draft) || retries)}
						onClick={review}
						size="sm"
					>
						{retries ? "Add it now" : "Review change"}
					</Button>
				</div>
			</div>
			{dto.unavailableReason ? (
				<p className="text-muted-foreground text-xs">
					{dto.unavailableReason}.
				</p>
			) : null}
			{reviewing ? (
				<PlanStorageReview
					onDone={onDone}
					onOpenChange={setReviewing}
					storageGb={draft}
				/>
			) : null}
		</div>
	);
}
