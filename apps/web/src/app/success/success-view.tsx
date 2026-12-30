"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { PAID_AGAIN_MESSAGE } from "@alchemy/shared/billing-grace";
import { type GameDefinition, getGame } from "@alchemy/shared/games";
import { LOCATIONS } from "@alchemy/shared/plans";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Check, Circle, Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { CopyButton } from "@/components/copy-button";
import { GameIcon } from "@/components/game-icon";
import { LocationName } from "@/components/location-flag";
import { ServerStatusBadge } from "@/components/server-status-badge";
import { SkeletonOf, useIsSample } from "@/components/skullet";
import { addonPaidText } from "@/lib/addon-paid";
import { api } from "@/lib/api";
import { firstBootText } from "@/lib/copy";
import { errorMessage } from "@/lib/errors";
import { inlineJobLog } from "@/lib/panel/jobs";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { PROVISION_STEPS, provisionStepIndex } from "@/lib/server-status";
import {
	confirmingPaymentCopy,
	type ProgressCopy,
	readTrialUpgrade,
	TRIAL_UPGRADE_STEPS,
	type TrialUpgradePhase,
	trialUpgradeCopy,
	trialUpgradePhase,
	trialUpgradeRuns,
	trialUpgradeStep,
} from "@/lib/trial-upgrade";

import { SAMPLE_NEW_SERVER } from "./skeleton-samples";

const POLL_MS = 3000;
/** After this long without the payment, explain that the webhook may be delayed. */
const SLOW_PAYMENT_MS = 60_000;
const DONE_STATUSES = new Set([
	"active",
	"hibernated",
	"error",
	"deleted",
	"deleting",
	"unreachable",
]);
/**
 * The payment is not confirmed yet: a new server's first one, or the one
 * that brings a suspended server back.
 */
const UNPAID_STATUSES = new Set(["pending_payment", "suspended"]);

const SETUP_STEPS = PROVISION_STEPS.map((step) => step.label);

/** Paid again after a suspension: still asleep, its start is on the way. */
function isWaking(server: GameServerDto): boolean {
	return (
		server.status === "hibernated" &&
		server.statusMessage === PAID_AGAIN_MESSAGE
	);
}

/** How far the upgrade of a free trial is (#276); null for other payments. */
function upgradePhase(
	server: GameServerDto,
	upgradeFrom: string | null
): TrialUpgradePhase | null {
	return isWaking(server) ? null : trialUpgradePhase(server, upgradeFrom);
}

/** Nothing more will change here by itself. */
function isSettled(
	server: GameServerDto,
	upgrade: TrialUpgradePhase | null
): boolean {
	return upgrade
		? !trialUpgradeRuns(upgrade)
		: DONE_STATUSES.has(server.status) && !isWaking(server);
}

export function SuccessView() {
	const searchParams = useSearchParams();
	const serverId = searchParams.get("serverId");

	if (!serverId) {
		return (
			<div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-24 text-center">
				<h1 className="font-semibold text-3xl tracking-[-0.03em]">
					Payment successful
				</h1>
				<p className="mt-2 text-muted-foreground text-sm">
					Your server appears in your server list once setup starts.
				</p>
				<Link className={cn(buttonVariants(), "mt-6")} href={routes.dashboard}>
					Go to your servers
				</Link>
			</div>
		);
	}
	const addonText = addonPaidText(searchParams.get("addon"));
	return addonText ? (
		<AddonPaid serverId={serverId} text={addonText} />
	) : (
		<ProvisioningProgress serverId={serverId} />
	);
}

/** After the checkout of an add-on: the server itself is not set up again. */
function AddonPaid({ serverId, text }: { serverId: string; text: string }) {
	return (
		<div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-24 text-center">
			<h1 className="font-semibold text-3xl tracking-[-0.03em]">
				Thanks for your payment
			</h1>
			<p className="mt-2 text-muted-foreground text-sm">{text}</p>
			<Link
				className={cn(buttonVariants(), "mt-6")}
				href={routes.server(serverId)}
			>
				Open your server
			</Link>
		</div>
	);
}

function progressCopy(
	server: GameServerDto,
	game: GameDefinition | undefined,
	slowPayment: boolean
): ProgressCopy {
	if (isWaking(server)) {
		return {
			body: "Your payment arrived. The server starts with all its files, which usually takes a few minutes. You can safely leave this page.",
			title: "Starting your server…",
		};
	}
	if (server.status === "active" || server.status === "hibernated") {
		return {
			body: "Share the address below with your players.",
			title: "Your server is ready",
		};
	}
	if (server.status === "error") {
		return {
			body:
				server.statusMessage ??
				"Something went wrong. Open the server to try again, or use Get help there to reach support.",
			title: "Setup failed",
		};
	}
	if (UNPAID_STATUSES.has(server.status)) {
		return confirmingPaymentCopy(slowPayment);
	}
	return {
		body: `This takes ${firstBootText(game)}. You can safely leave this page.`,
		title: "Setting up your server…",
	};
}

function StepIcon({
	done,
	active,
	waiting,
}: {
	done: boolean;
	active: boolean;
	waiting: boolean;
}) {
	if (done) {
		return <Check className="size-3.5" />;
	}
	if (active) {
		return <Loader2 className="size-3.5 animate-spin" />;
	}
	if (waiting) {
		return <Clock className="size-3.5 text-muted-foreground" />;
	}
	return <Circle className="size-3.5 text-muted-foreground/50" />;
}

function useNow(intervalMs: number) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
		return () => window.clearInterval(timer);
	}, [intervalMs]);
	return now;
}

function ProvisioningLog({
	serverId,
	enabled,
}: {
	serverId: string;
	enabled: boolean;
}) {
	const jobs = useQuery({
		enabled,
		queryFn: () => api.jobs(serverId),
		queryKey: [...queryKeys.server(serverId), "jobs"],
		refetchInterval: enabled ? POLL_MS : false,
	});
	const latestJob = jobs.data?.jobs
		.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
		.at(0);
	const logRef = useRef<HTMLDivElement>(null);
	// Pre-v3 APIs return the full log; v3 returns the owner's `logTail`.
	const logTail =
		(latestJob ? inlineJobLog(latestJob) : null)
			?.split("\n")
			.slice(-60)
			.join("\n") ?? "";

	useEffect(() => {
		if (logTail && logRef.current) {
			logRef.current.scrollTop = logRef.current.scrollHeight;
		}
	}, [logTail]);

	if (!logTail) {
		return null;
	}
	return (
		<div
			aria-label="Setup log"
			className="mt-6 max-h-64 overflow-auto rounded-lg bg-[#0a0a0a] p-4"
			ref={logRef}
			role="log"
		>
			<pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-neutral-300 leading-relaxed">
				{logTail}
			</pre>
		</div>
	);
}

function ProvisioningProgress({ serverId }: { serverId: string }) {
	const startedAt = useRef(Date.now());
	const now = useNow(1000);
	// The plan of the free trial when this payment upgrades it: kept by the
	// tab that left for the checkout, else seen here while the trial runs.
	const [upgradeFrom, setUpgradeFrom] = useState(() =>
		readTrialUpgrade(serverId)
	);

	const server = useQuery({
		queryFn: () => api.getServer(serverId),
		queryKey: queryKeys.server(serverId),
		refetchInterval: ({ state: { data } }) =>
			data && isSettled(data, upgradePhase(data, upgradeFrom))
				? false
				: POLL_MS,
	});
	if (upgradeFrom === null && server.data?.trial) {
		setUpgradeFrom(server.data.planId);
	}

	// A failed refresh keeps the server that is already shown.
	if (server.isError && !server.data) {
		return (
			<div className="mx-auto max-w-xl px-4 py-24 text-center">
				<h1 className="font-semibold text-2xl tracking-[-0.02em]">
					We couldn't find that server
				</h1>
				<p className="mt-2 text-muted-foreground text-sm">
					{errorMessage(server.error)}
				</p>
				<Link
					className={cn(buttonVariants({ variant: "outline" }), "mt-6")}
					href={routes.dashboard}
				>
					Go to your servers
				</Link>
			</div>
		);
	}

	return (
		<SkeletonOf
			data={server.data}
			id="success-progress"
			label="Loading server"
			sample={SAMPLE_NEW_SERVER}
		>
			{(data) => (
				<ProgressBody
					data={data}
					upgrade={upgradePhase(data, upgradeFrom)}
					waitedMs={now - startedAt.current}
				/>
			)}
		</SkeletonOf>
	);
}

/** The setup progress of a server once it is known. */
function ProgressBody({
	data,
	upgrade,
	waitedMs,
}: {
	data: GameServerDto;
	upgrade: TrialUpgradePhase | null;
	/** How long this page has been open. */
	waitedMs: number;
}) {
	const isSample = useIsSample();
	const game = getGame(data.gameId);
	const location = LOCATIONS[data.location];
	const waking = isWaking(data);
	const setupStep = waking ? 1 : provisionStepIndex(data.status);
	const stepIndex = upgrade ? trialUpgradeStep(upgrade) : setupStep;
	const steps = upgrade ? TRIAL_UPGRADE_STEPS : SETUP_STEPS;
	const failed = upgrade ? upgrade === "failed" : data.status === "error";
	const ready = upgrade
		? upgrade === "done"
		: data.status === "active" || (data.status === "hibernated" && !waking);
	const unpaid = upgrade === "paying" || UNPAID_STATUSES.has(data.status);
	const provisioning = !(upgrade || unpaid || isSettled(data, upgrade));
	const slowPayment = unpaid && waitedMs > SLOW_PAYMENT_MS;
	const copy = upgrade
		? trialUpgradeCopy(data, upgrade, slowPayment)
		: progressCopy(data, game, slowPayment);

	return (
		<div className="mx-auto w-full max-w-2xl px-4 py-14 sm:px-6">
			<div className="flex items-start justify-between gap-4">
				<div className="min-w-0">
					<h1 className="truncate font-semibold text-3xl tracking-[-0.03em]">
						{data.name}
					</h1>
					<p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
						<GameIcon className="size-5" gameId={data.gameId} />
						{game?.name} ·
						<LocationName location={location} />
					</p>
				</div>
				<ServerStatusBadge
					className="mt-2 shrink-0"
					powerState={data.powerState}
					status={data.status}
				/>
			</div>

			<div aria-live="polite" className="mt-10">
				<h2 className="font-medium">{copy.title}</h2>
				<p
					className={cn(
						"mt-1 text-sm",
						failed ? "text-destructive" : "text-muted-foreground"
					)}
				>
					{copy.body}
				</p>
				<ol className="mt-6 space-y-3">
					{steps.map((label, i) => {
						const done = stepIndex > i || ready;
						const active = !(failed || done) && stepIndex === i;
						return (
							<li className="flex items-center gap-3 text-sm" key={label}>
								<span className="flex size-4 items-center justify-center">
									<StepIcon
										active={active}
										done={done}
										waiting={unpaid && i === 0}
									/>
								</span>
								<span
									className={cn(!(done || active) && "text-muted-foreground")}
								>
									{label}
								</span>
							</li>
						);
					})}
				</ol>
				<ProvisioningLog
					enabled={provisioning && !isSample}
					serverId={data.id}
				/>
				{ready && data.connectAddress ? (
					<div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-4 py-3">
						<span className="text-[13px] text-muted-foreground">
							Server address
						</span>
						<span className="flex min-w-0 items-center gap-1">
							<code className="truncate font-sans text-sm tabular-nums">
								{data.connectAddress}
							</code>
							<CopyButton label="Copy address" value={data.connectAddress} />
						</span>
					</div>
				) : null}
			</div>

			<div className="mt-10 flex flex-wrap gap-2">
				<Link
					className={buttonVariants({
						variant: ready ? "default" : "outline",
					})}
					href={routes.server(data.id)}
					prefetch={isSample ? false : undefined}
				>
					Open server panel
				</Link>
				<Link
					className={buttonVariants({ variant: "ghost" })}
					href={routes.dashboard}
				>
					Back to your servers
				</Link>
			</div>
		</div>
	);
}
