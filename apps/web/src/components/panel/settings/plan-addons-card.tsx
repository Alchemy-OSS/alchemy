"use client";

import type { PlanAddonsDto } from "@alchemy/shared/plan-addons";
import { Badge } from "@alchemy/ui/components/badge";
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
import Link from "next/link";
import { useCallback, useState } from "react";

import { errorMessage } from "@/lib/errors";
import {
	freeSlots,
	type PlanAddonRow,
	planAddonsKey,
	rowMax,
	showPlanAddons,
	unitPrice,
	visibleRows,
} from "@/lib/panel/plan-addons";
import { planAddonsApi } from "@/lib/panel/plan-addons-api";
import { routes } from "@/lib/routes";
import { useFeatures } from "@/lib/use-billing";

import { usePanel } from "../panel-context";
import { ExtraServerDialog } from "./extra-server-dialog";
import { PlanAddonsReview } from "./plan-addons-review";

/**
 * Plan add-ons of a server (extra memory, extra servers), owner only.
 * Nothing renders unless the platform sells them (`features.planAddons`:
 * billing on and their Polar products or meter set up).
 */
export function PlanAddonsCard() {
	const { isOwner, server } = usePanel();
	const features = useFeatures();
	const enabled = features.planAddons === true && isOwner;
	const query = useQuery({
		enabled,
		queryFn: () => planAddonsApi.get(server.id),
		queryKey: planAddonsKey(server.id),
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
					<CardTitle>Plan add-ons</CardTitle>
				</CardHeader>
				<CardContent className="grid justify-items-start gap-3 text-sm">
					<p className="text-destructive" role="alert">
						Could not load the add-ons of this server:{" "}
						{errorMessage(query.error)}
					</p>
					<Button onClick={retry} size="sm" variant="outline">
						Try again
					</Button>
				</CardContent>
			</Card>
		);
	}
	if (!(query.data && showPlanAddons(query.data))) {
		return null;
	}
	return <PlanAddonsBody dto={query.data} />;
}

const ROW_TITLES: Record<PlanAddonRow, string> = {
	memory: "Extra memory",
	servers: "Extra servers",
};

function rowQuantity(dto: PlanAddonsDto, row: PlanAddonRow): number {
	return row === "memory" ? dto.extraMemory.gb : dto.extraServers.count;
}

function PlanAddonsBody({ dto }: { dto: PlanAddonsDto }) {
	if (dto.extraServerOf) {
		return (
			<Card>
				<CardHeader>
					<CardTitle>Plan add-ons</CardTitle>
				</CardHeader>
				<CardContent className="text-muted-foreground text-sm">
					This is an extra server paid with the add-ons of another server. Its
					memory and the number of extra servers are changed on the{" "}
					<Link
						className="underline underline-offset-2 hover:text-foreground"
						href={routes.server(dto.extraServerOf)}
					>
						main server
					</Link>
					.
				</CardContent>
			</Card>
		);
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Plan add-ons</CardTitle>
				<CardDescription>
					More memory for this server, or more servers on the same plan, added
					to your bill. A change in the middle of a month is charged or credited
					pro rata.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-5">
				{dto.pendingCheckout ? (
					<p className="rounded-md border px-3 py-2 text-sm">
						A checkout for an add-on is open and unpaid. The add-on is added as
						soon as Polar confirms the payment.
					</p>
				) : null}
				{visibleRows(dto).map((row) => (
					// Remounts with the new quantity once a change is applied.
					<AddonRow
						dto={dto}
						key={`${row}:${rowQuantity(dto, row)}`}
						row={row}
					/>
				))}
			</CardContent>
		</Card>
	);
}

function AddonRow({ dto, row }: { dto: PlanAddonsDto; row: PlanAddonRow }) {
	const current = rowQuantity(dto, row);
	const [draft, setDraft] = useState(current);
	const [reviewing, setReviewing] = useState(false);
	const [creating, setCreating] = useState(false);
	const max = rowMax(dto, row);
	const availability = row === "memory" ? dto.extraMemory : dto.extraServers;
	// Removing is always possible; adding only when the API allows it.
	const canAdd = availability.available && draft < max;
	const unit = row === "memory" ? "GB" : "";
	const down = useCallback(
		() => setDraft((value) => Math.max(0, value - 1)),
		[]
	);
	const up = useCallback(
		() => setDraft((value) => Math.min(max, value + 1)),
		[max]
	);
	const review = useCallback(() => setReviewing(true), []);
	const create = useCallback(() => setCreating(true), []);
	const onDone = useCallback(() => {
		setReviewing(false);
		setDraft(current);
	}, [current]);
	const slots = row === "servers" ? freeSlots(dto) : 0;
	return (
		<section
			aria-label={ROW_TITLES[row]}
			className="grid gap-3 border-t pt-4 first:border-t-0 first:pt-0"
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="grid gap-0.5">
					<p className="font-medium text-sm">{ROW_TITLES[row]}</p>
					<p className="text-muted-foreground text-xs">
						{unitPrice(dto, row)}
						{row === "memory"
							? `, up to ${dto.extraMemory.maxGb} GB on this plan`
							: `, up to ${dto.extraServers.max}, same plan and region as this server`}
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						aria-label={`Fewer ${ROW_TITLES[row].toLowerCase()}`}
						disabled={draft === 0}
						onClick={down}
						size="icon-sm"
						variant="outline"
					>
						<Minus />
					</Button>
					<span aria-live="polite" className="min-w-14 text-center text-sm">
						{draft} {unit}
					</span>
					<Button
						aria-label={`More ${ROW_TITLES[row].toLowerCase()}`}
						disabled={!canAdd}
						onClick={up}
						size="icon-sm"
						variant="outline"
					>
						<Plus />
					</Button>
					<Button
						disabled={draft === current}
						onClick={review}
						size="sm"
					>
						Review change
					</Button>
				</div>
			</div>
			{availability.unavailableReason && draft >= current ? (
				<p className="text-muted-foreground text-xs">
					{availability.unavailableReason}.
				</p>
			) : null}
			{row === "servers" ? (
				<ExtraServerList
					dto={dto}
					onCreate={create}
					slots={slots}
				/>
			) : null}
			{reviewing ? (
				<PlanAddonsReview
					dto={dto}
					onDone={onDone}
					onOpenChange={setReviewing}
					quantity={draft}
					row={row}
				/>
			) : null}
			{creating ? (
				<ExtraServerDialog dto={dto} onOpenChange={setCreating} open />
			) : null}
		</section>
	);
}

function ExtraServerList({
	dto,
	onCreate,
	slots,
}: {
	dto: PlanAddonsDto;
	onCreate: () => void;
	slots: number;
}) {
	if (dto.extraServers.servers.length === 0 && slots === 0) {
		return null;
	}
	return (
		<div className="grid gap-2">
			{dto.extraServers.servers.map((extra) => (
				<div
					className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
					key={extra.id}
				>
					<Link
						className="underline-offset-2 hover:underline"
						href={routes.server(extra.id)}
					>
						{extra.name}
					</Link>
					<Badge variant="outline">{extra.status}</Badge>
				</div>
			))}
			{slots > 0 ? (
				<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
					<p className="text-muted-foreground">
						{slots} paid extra server{slots === 1 ? "" : "s"} still to create.
					</p>
					<Button onClick={onCreate} size="sm" variant="outline">
						Create extra server
					</Button>
				</div>
			) : null}
		</div>
	);
}
