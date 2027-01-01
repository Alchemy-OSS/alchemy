"use client";

import type {
	PriceBookVersionDto,
	PriceWatchAdmin,
} from "@alchemy/shared/price-watch/dto";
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
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { PullToRefresh } from "@/components/pull-to-refresh";
import { LoadingPart, SkeletonOf } from "@/components/skullet";
import {
	formatCost,
	formatItemPrice,
	formatMargin,
	formatPriceChange,
	marginTone,
	priceItemLabel,
	priceWatchStatusText,
	sortPriceItems,
} from "@/lib/admin-prices";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatRelativeTime } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { useAccount } from "@/lib/use-billing";

import { NotAnOperator } from "./not-an-operator";
import { SAMPLE_PRICE_WATCH } from "./skeleton-samples";

const POLL_MS = 60_000;
const TONE_CLASS = {
	danger: "text-destructive",
	default: "",
	warning: "text-warning",
} as const;

function Fact({ label, value }: { label: string; value: string }) {
	return (
		<div className="min-w-0">
			<span className="block text-[13px] text-muted-foreground">{label}</span>
			<span className="mt-0.5 block font-medium text-sm tabular-nums">
				{value}
			</span>
		</div>
	);
}

function Summary({ view }: { view: PriceWatchAdmin }) {
	const { fx, summary } = view;
	const notices = Object.entries(view.notices)
		.map(([status, count]) => `${count} ${status}`)
		.join(", ");
	return (
		<div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-5">
			<Fact label="Status" value={priceWatchStatusText(summary.status)} />
			<Fact
				label="Last check"
				value={
					summary.checkedAt ? formatRelativeTime(summary.checkedAt) : "Never"
				}
			/>
			<Fact
				label="Price book"
				value={`Version ${summary.bookVersion}${summary.pendingVersion === null ? "" : `, version ${summary.pendingVersion} waiting for Polar`}`}
			/>
			<Fact
				label="EUR to USD"
				value={`${fx.live ?? "no live rate"} live, ${fx.buffered} buffered, ${fx.used} used${fx.aboveBuffer ? " (above the buffer)" : ""}`}
			/>
			<Fact label="Price notices" value={notices || "None"} />
		</div>
	);
}

function Problems({ view }: { view: PriceWatchAdmin }) {
	const lines = [
		...view.problems,
		...(view.fetchError ? [`Last fetch: ${view.fetchError}`] : []),
		...(view.fx.error ? [`ECB: ${view.fx.error}`] : []),
		...(view.pending?.polar.lastError
			? [`Polar sync: ${view.pending.polar.lastError}`]
			: []),
	];
	if (lines.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Needs attention</CardTitle>
			</CardHeader>
			<CardContent>
				<ul className="list-disc space-y-1 pl-5 text-sm">
					{lines.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</CardContent>
		</Card>
	);
}

function ItemsTable({ view }: { view: PriceWatchAdmin }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Every price we sell</CardTitle>
				<CardDescription>
					Cost at the most expensive location of each zone, at the EUR rate in
					use. Paused items cannot be bought until their margin is back.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table striped>
					<TableHeader>
						<TableRow>
							<TableHead>Item</TableHead>
							<TableHead className="text-right">Cost</TableHead>
							<TableHead className="text-right">Price</TableHead>
							<TableHead className="text-right">Margin</TableHead>
							<TableHead>State</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{sortPriceItems(view.items).map((item) => (
							<TableRow key={item.key}>
								<TableCell>{priceItemLabel(item)}</TableCell>
								<TableCell className="text-right tabular-nums">
									{formatCost(item.costCents)}
								</TableCell>
								<TableCell className="text-right tabular-nums">
									{formatItemPrice(item)}
								</TableCell>
								<TableCell
									className={cn(
										"text-right tabular-nums",
										TONE_CLASS[marginTone(item.margin, item.floor)]
									)}
								>
									{formatMargin(item.margin)}
								</TableCell>
								<TableCell>
									{item.paused ? (
										<Badge variant="destructive">Paused</Badge>
									) : null}
									{item.sellable ? null : (
										<Badge variant="outline">Retired</Badge>
									)}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

function versionState(version: PriceBookVersionDto): string {
	const { polar } = version;
	if (polar.status === "pending") {
		return `Waiting for Polar (${polar.attempts} attempt(s))`;
	}
	if (polar.status === "superseded") {
		return "Replaced by a later version";
	}
	return polar.syncedAt ? `Live ${formatRelativeTime(polar.syncedAt)}` : "Live";
}

function VersionsTable({ versions }: { versions: PriceBookVersionDto[] }) {
	if (versions.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Price book versions</CardTitle>
				<CardDescription>
					Version 0 is the price list the platform shipped with. Existing
					customers get an email and the new price from their first renewal at
					least 30 days later.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table striped>
					<TableHeader>
						<TableRow>
							<TableHead>Version</TableHead>
							<TableHead>Changes</TableHead>
							<TableHead>State</TableHead>
							<TableHead className="text-right">Notified</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{versions.map((version) => (
							<TableRow key={version.book.version}>
								<TableCell className="tabular-nums">
									{version.book.version}
								</TableCell>
								<TableCell className="text-sm">
									{version.changes.map(formatPriceChange).join("; ")}
								</TableCell>
								<TableCell className="text-sm">
									{versionState(version)}
								</TableCell>
								<TableCell className="text-right tabular-nums">
									{version.noticesSent}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

/** Operator price watch page (`/admin/prices`). */
export function PriceWatchView() {
	const account = useAccount();
	const isAdmin = account.data?.isAdmin === true;
	const queryClient = useQueryClient();
	const view = useQuery({
		enabled: isAdmin,
		queryFn: () => api.admin.priceWatch(),
		queryKey: queryKeys.adminPriceWatch,
		refetchInterval: POLL_MS,
		refetchIntervalInBackground: false,
	});
	const run = useMutation({
		mutationFn: (acceptPrices: boolean) =>
			acceptPrices ? api.admin.acceptPriceWatch() : api.admin.runPriceWatch(),
		onError: (error) => toast.error(errorMessage(error)),
		onSuccess: () => {
			toast.success("Price watch ran");
			queryClient.invalidateQueries({ queryKey: queryKeys.adminPriceWatch });
		},
	});
	const runNow = useCallback(() => run.mutate(false), [run]);
	const [accepting, setAccepting] = useState(false);
	const openAccept = useCallback(() => setAccepting(true), []);
	// Only the first click counts: the dialog stays clickable while it closes.
	const accept = useCallback(() => {
		if (!accepting || run.isPending) {
			return;
		}
		setAccepting(false);
		run.mutate(true);
	}, [accepting, run]);
	const refresh = useCallback(() => view.refetch(), [view]);

	if (!(account.isPending || isAdmin)) {
		return <NotAnOperator />;
	}
	const { data } = view;
	return (
		<div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-10 sm:px-6">
			<LoadingPart
				id="admin-prices-header"
				label="Loading prices"
				loading={account.isPending}
			>
				<div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
					<div>
						<h1 className="font-semibold text-2xl tracking-tight">Prices</h1>
						<p className="mt-1 text-muted-foreground text-sm">
							Hetzner costs against our prices, checked every 6 hours.{" "}
							<Link className="underline" href={routes.admin}>
								Fleet
							</Link>
						</p>
					</div>
					<div className="flex gap-2">
						<Button
							aria-label="Refresh"
							disabled={view.isFetching}
							onClick={refresh}
							size="icon-sm"
							variant="outline"
						>
							<RefreshCw className={cn(view.isFetching && "animate-spin")} />
						</Button>
						<PullToRefresh onRefresh={refresh} />
						<Button disabled={run.isPending} onClick={runNow} variant="outline">
							{run.isPending ? <Loader2 className="animate-spin" /> : <Play />}
							Run now
						</Button>
						{data?.summary.status === "suspect" ? (
							<Button disabled={run.isPending} onClick={openAccept}>
								Accept Hetzner's prices
							</Button>
						) : null}
						<AlertDialog onOpenChange={setAccepting} open={accepting}>
							<AlertDialogContent>
								<AlertDialogHeader>
									<AlertDialogTitle>Accept Hetzner's prices?</AlertDialogTitle>
									<AlertDialogDescription>
										Check the new prices in the Hetzner console first. Accepting
										uses what Hetzner returns now, raises our prices where the
										margin needs it and resumes paused sales once they are live.
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel>Cancel</AlertDialogCancel>
									<AlertDialogAction disabled={run.isPending} onClick={accept}>
										Accept
									</AlertDialogAction>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AlertDialog>
					</div>
				</div>
			</LoadingPart>
			<SkeletonOf
				data={data}
				id="admin-prices"
				label="Loading prices"
				sample={SAMPLE_PRICE_WATCH}
			>
				{(value) => (
					<div className="space-y-6">
						<Summary view={value} />
						<Problems view={value} />
						<ItemsTable view={value} />
						<VersionsTable versions={value.versions} />
					</div>
				)}
			</SkeletonOf>
		</div>
	);
}
