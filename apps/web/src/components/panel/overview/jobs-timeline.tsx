"use client";

import type { ProvisionJobStatus } from "@alchemy/shared/api";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { useQuery } from "@tanstack/react-query";
import {
	CheckCircle2,
	ChevronRight,
	CircleDashed,
	Loader2,
	Lock,
	XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SkeletonBox } from "skullet/react";

import { Ago } from "@/components/ago-time";
import { SkeletonOf, useIsSample } from "@/components/skullet";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { formatDuration } from "@/lib/panel/format";
import {
	ERROR_CLASS_LABELS,
	inlineJobLog,
	type JobListItem,
	jobActionLabel,
	jobStartsOpen,
	needsJobDetail,
	sortJobs,
	timelineCollapsedByDefault,
} from "@/lib/panel/jobs";
import { panelKeys } from "@/lib/panel/queries";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import { SAMPLE_JOBS } from "./skeleton-samples";

const VISIBLE_JOBS = 5;
const ACTIVE_POLL_MS = 15_000;

function StatusIcon({ status }: { status: ProvisionJobStatus }) {
	switch (status) {
		case "succeeded":
			return <CheckCircle2 className="size-4 text-muted-foreground" />;
		case "failed":
			return <XCircle className="size-4 text-destructive" />;
		case "running":
			return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
		case "canceled":
			return <XCircle className="size-4 text-muted-foreground" />;
		default:
			return <CircleDashed className="size-4 text-muted-foreground" />;
	}
}

function jobDuration(job: JobListItem): string | null {
	if (!job.startedAt) {
		return null;
	}
	const end = job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now();
	return formatDuration((end - new Date(job.startedAt).getTime()) / 1000);
}

function JobLog({ log }: { log: string }) {
	const ref = useRef<HTMLPreElement>(null);
	const stickRef = useRef(true);
	const onScroll = useCallback(() => {
		const el = ref.current;
		if (el) {
			stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
		}
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the log grows.
	useEffect(() => {
		const el = ref.current;
		if (el && stickRef.current) {
			el.scrollTop = el.scrollHeight;
		}
	}, [log]);
	return (
		<pre
			className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black p-3 font-mono text-[11px] text-neutral-300 leading-relaxed"
			onScroll={onScroll}
			ref={ref}
		>
			{log.trim() ? log : "No output yet."}
		</pre>
	);
}

function RestrictedLog() {
	return (
		<p className="flex items-center gap-1.5 text-muted-foreground text-xs">
			<Lock className="size-3.5" />
			Log available to admins (members with the Settings permission).
		</p>
	);
}

function isAccessDenied(error: unknown): boolean {
	return (
		error instanceof ApiRequestError &&
		(error.status === 403 || error.status === 404)
	);
}

/** Full log of an expanded v3 job, fetched on demand (v3 H7/H8). */
function JobDetailLog({ job }: { job: JobListItem }) {
	const { server } = usePanel();
	const isSample = useIsSample();
	const detail = useQuery({
		enabled: !isSample,
		queryFn: () => api.jobDetail(server.id, job.id),
		queryKey: panelKeys.jobDetail(server.id, job.id),
		// Live frames append to the cached log; no polling needed.
		staleTime: Number.POSITIVE_INFINITY,
	});
	if (detail.isError) {
		if (isAccessDenied(detail.error)) {
			return <RestrictedLog />;
		}
		return (
			<p className="text-muted-foreground text-xs">
				Couldn't load the log: {errorMessage(detail.error)}
			</p>
		);
	}
	if (detail.isPending) {
		const tail = inlineJobLog(job);
		return tail ? (
			<JobLog log={tail} />
		) : (
			<SkeletonBox height="6rem" width="100%" />
		);
	}
	return (
		<>
			{detail.data.error ? (
				<p className="text-destructive text-xs">{detail.data.error}</p>
			) : null}
			<JobLog log={detail.data.log} />
		</>
	);
}

function JobBody({ job }: { job: JobListItem }) {
	const { can } = usePanel();
	const classLabel =
		job.status === "failed" && job.errorClass
			? ERROR_CLASS_LABELS[job.errorClass]
			: null;
	let log: React.ReactNode;
	if (!needsJobDetail(job)) {
		// Pre-v3 API: the list already carries the full log.
		log = <JobLog log={job.log ?? ""} />;
	} else if (can("settings")) {
		log = <JobDetailLog job={job} />;
	} else {
		log = <RestrictedLog />;
	}
	return (
		<div className="space-y-2 pb-3 pl-8">
			{classLabel ? (
				<p className="text-muted-foreground text-xs">{classLabel}</p>
			) : null}
			{job.error ? (
				<p className="text-destructive text-xs">{job.error}</p>
			) : null}
			{log}
		</div>
	);
}

function JobRow({
	job,
	defaultOpen,
}: {
	job: JobListItem;
	defaultOpen: boolean;
}) {
	const formatDateTime = useFormatDateTime();
	const [open, setOpen] = useState(defaultOpen);
	useEffect(() => {
		if (defaultOpen) {
			setOpen(true);
		}
	}, [defaultOpen]);
	const duration = jobDuration(job);
	return (
		<Collapsible onOpenChange={setOpen} open={open} render={<li />}>
			<CollapsibleTrigger className="group/job flex w-full items-center gap-3 rounded-md px-1 py-2.5 text-left outline-none hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring">
				<ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/job:rotate-90" />
				<StatusIcon status={job.status} />
				<div className="min-w-0 flex-1">
					<div className="truncate font-medium text-sm">
						{jobActionLabel(job)}
					</div>
					<div className="text-muted-foreground text-xs">
						<time
							dateTime={job.createdAt}
							title={formatDateTime(job.createdAt)}
						>
							<Ago at={job.createdAt} />
						</time>
						{duration ? ` · ${duration}` : null}
						{job.attempts > 1 ? ` · attempt ${job.attempts}` : null}
					</div>
				</div>
				<Badge
					className="capitalize"
					variant={job.status === "failed" ? "destructive" : "outline"}
				>
					{job.status}
				</Badge>
			</CollapsibleTrigger>
			<CollapsibleContent>
				<JobBody job={job} />
			</CollapsibleContent>
		</Collapsible>
	);
}

function CollapsedSummary({ job }: { job: JobListItem }) {
	const formatDateTime = useFormatDateTime();
	return (
		<p className="flex items-center gap-2 text-muted-foreground text-sm">
			<StatusIcon status={job.status} />
			<span>
				{jobActionLabel(job)} succeeded{" "}
				<time
					dateTime={job.finishedAt ?? job.createdAt}
					title={formatDateTime(job.finishedAt ?? job.createdAt)}
				>
					<Ago at={job.finishedAt ?? job.createdAt} />
				</time>
			</span>
		</p>
	);
}

function TimelineBody({
	expanded,
	jobs,
	onToggleAll,
	showAll,
}: {
	expanded: boolean | null;
	jobs: JobListItem[];
	onToggleAll: () => void;
	showAll: boolean;
}) {
	const sorted = sortJobs(jobs);
	const [latest] = sorted;
	const collapsed = timelineCollapsedByDefault(sorted) && expanded !== true;
	if (sorted.length === 0) {
		return <p className="text-muted-foreground text-sm">No deployments yet.</p>;
	}
	if (collapsed && latest) {
		return <CollapsedSummary job={latest} />;
	}
	const visible = showAll ? sorted : sorted.slice(0, VISIBLE_JOBS);
	return (
		<>
			<ul className="rounded-xl bg-card px-3 py-1">
				{visible.map((job) => (
					<JobRow
						defaultOpen={jobStartsOpen(job, latest?.id)}
						job={job}
						key={job.id}
					/>
				))}
			</ul>
			{sorted.length > VISIBLE_JOBS ? (
				<Button
					className="mt-2"
					onClick={onToggleAll}
					size="xs"
					variant="ghost"
				>
					{showAll ? "Show fewer" : `Show all ${sorted.length} jobs`}
				</Button>
			) : null}
		</>
	);
}

/** Deploy / hibernate / wake history with on-demand logs and a live tail. */
export function JobsTimeline() {
	const { server } = usePanel();
	const query = useQuery({
		queryFn: () => api.jobs(server.id),
		queryKey: panelKeys.jobs(server.id),
		refetchInterval: (q) =>
			q.state.data?.jobs.some(
				(j) => j.status === "running" || j.status === "queued"
			)
				? ACTIVE_POLL_MS
				: false,
		refetchIntervalInBackground: false,
	});
	const [showAll, setShowAll] = useState(false);
	/** null: follow the default (collapsed while the latest job succeeded). */
	const [expanded, setExpanded] = useState<boolean | null>(null);
	const toggleAll = useCallback(() => setShowAll((v) => !v), []);
	const collapsible = timelineCollapsedByDefault(query.data?.jobs ?? []);
	const collapsed = collapsible && expanded !== true;
	const toggleExpanded = useCallback(
		() => setExpanded(collapsed ? true : null),
		[collapsed]
	);

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Deployments</CardTitle>
				{collapsible ? (
					<CardAction>
						<Button
							aria-expanded={!collapsed}
							onClick={toggleExpanded}
							size="xs"
							variant="ghost"
						>
							{collapsed ? "Show history" : "Hide history"}
						</Button>
					</CardAction>
				) : null}
			</CardHeader>
			<CardContent>
				{query.isError ? (
					<p className="text-muted-foreground text-sm">
						Couldn't load deployments: {errorMessage(query.error)}
					</p>
				) : (
					<SkeletonOf
						data={query.data?.jobs}
						id="panel-jobs"
						label="Loading deployments"
						sample={SAMPLE_JOBS}
					>
						{(jobs) => (
							<TimelineBody
								expanded={expanded}
								jobs={jobs}
								onToggleAll={toggleAll}
								showAll={showAll}
							/>
						)}
					</SkeletonOf>
				)}
			</CardContent>
		</Card>
	);
}
