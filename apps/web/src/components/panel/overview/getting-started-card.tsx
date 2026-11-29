"use client";

import { Button } from "@alchemy/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, Circle, Copy, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import {
	ADDRESS_COPIED_EVENT,
	EMPTY_PROGRESS,
	type GettingStartedProgress,
	type GettingStartedStep,
	gettingStartedSteps,
	loadProgress,
	saveProgress,
	showGettingStarted,
	updateProgress,
} from "@/lib/panel/getting-started";
import { panelKeys } from "@/lib/panel/queries";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { GuardedLink } from "../navigation-guard";
import { agentAvailable, usePanel } from "../panel-context";

const STEP_ACTION =
	"inline-flex shrink-0 items-center gap-1 rounded-md text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline focus-visible:underline-offset-4";

/** The one click that does an open step, where the panel can offer it. */
function StepAction({ step }: { step: GettingStartedStep }) {
	const { basePath, can, server } = usePanel();
	const address = server.connectAddress;
	const copy = useCallback(() => {
		if (!address) {
			return;
		}
		navigator.clipboard.writeText(address).then(
			() => {
				toast.success("Address copied");
				window.dispatchEvent(new Event(ADDRESS_COPIED_EVENT));
			},
			() => toast.error("Could not access the clipboard")
		);
	}, [address]);
	if (step.id === "address" && address) {
		return (
			<button className={STEP_ACTION} onClick={copy} type="button">
				<Copy aria-hidden className="size-3.5" /> Copy
			</button>
		);
	}
	if (step.id === "backup" && can("backups")) {
		return (
			<GuardedLink className={STEP_ACTION} href={`${basePath}/backups`}>
				Backups <ArrowRight aria-hidden className="size-3.5" />
			</GuardedLink>
		);
	}
	if (step.id === "schedule" && can("schedules")) {
		return (
			<GuardedLink className={STEP_ACTION} href={`${basePath}/schedules`}>
				Schedules <ArrowRight aria-hidden className="size-3.5" />
			</GuardedLink>
		);
	}
	return null;
}

/** Persisted checklist progress for one server (v4 U8). */
function useProgress(serverId: string) {
	const [progress, setProgress] =
		useState<GettingStartedProgress>(EMPTY_PROGRESS);
	const [loaded, setLoaded] = useState(false);
	useEffect(() => {
		setProgress(loadProgress(serverId));
		setLoaded(true);
	}, [serverId]);
	const patch = useCallback(
		(next: Partial<GettingStartedProgress>) => {
			setProgress((prev) => {
				const merged = updateProgress(prev, next);
				if (merged !== prev) {
					saveProgress(serverId, merged);
				}
				return merged;
			});
		},
		[serverId]
	);
	return { loaded, patch, progress };
}

export function GettingStartedCard() {
	const { server, can } = usePanel();
	const socket = useServerSocket();
	const { loaded, patch, progress } = useProgress(server.id);
	const powerState = socket.powerState ?? server.powerState;
	const playersOnline = socket.stats?.players?.online ?? null;
	const live = agentAvailable(server);
	const active = loaded && !progress.dismissed;

	const backups = useQuery({
		enabled: active && live && can("backups"),
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
		staleTime: 60_000,
	});
	const schedules = useQuery({
		enabled: active && can("schedules"),
		queryFn: () => api.schedules.list(server.id),
		queryKey: panelKeys.schedules(server.id),
		staleTime: 60_000,
	});

	useEffect(() => {
		if (powerState === "running") {
			patch({ started: true });
		}
	}, [patch, powerState]);
	useEffect(() => {
		if ((playersOnline ?? 0) > 0) {
			patch({ joined: true });
		}
	}, [patch, playersOnline]);
	useEffect(() => {
		const onCopied = () => patch({ copied: true });
		window.addEventListener(ADDRESS_COPIED_EVENT, onCopied);
		return () => window.removeEventListener(ADDRESS_COPIED_EVENT, onCopied);
	}, [patch]);

	const dismiss = useCallback(() => patch({ dismissed: true }), [patch]);

	const steps = gettingStartedSteps({
		backups: backups.data?.backups.length ?? null,
		playersOnline,
		progress,
		schedules: schedules.data?.schedules.length ?? null,
		server: { powerState, status: server.status },
	});
	if (!(loaded && showGettingStarted(steps, progress))) {
		return null;
	}
	const done = steps.filter((step) => step.done).length;
	return (
		<section aria-labelledby="getting-started-heading">
			<div className="flex items-center justify-between gap-3 pb-2">
				<h2 className="font-medium text-sm" id="getting-started-heading">
					Getting started
					<span className="ml-2 font-normal text-muted-foreground tabular-nums">
						{done} of {steps.length} done
					</span>
				</h2>
				<Button
					aria-label="Dismiss getting started"
					onClick={dismiss}
					size="icon-xs"
					variant="ghost"
				>
					<X />
				</Button>
			</div>
			{/* Two columns from sm up: the list is a glance, not a screen. */}
			<ol className="grid gap-x-10 border-t sm:grid-cols-2">
				{steps.map((step) => (
					<li
						className="flex min-h-11 items-center gap-3 border-b py-2"
						key={step.id}
					>
						{step.done ? (
							<Check
								aria-hidden
								className="size-4 shrink-0 text-muted-foreground"
							/>
						) : (
							<Circle
								aria-hidden
								className="size-4 shrink-0 text-muted-foreground/60"
							/>
						)}
						<div className="min-w-0 flex-1">
							<p
								className={
									step.done
										? "text-muted-foreground text-sm"
										: "font-medium text-sm"
								}
							>
								{step.label}
								<span className="sr-only">
									{step.done ? " (done)" : " (to do)"}
								</span>
							</p>
							{step.done ? null : (
								<p className="text-muted-foreground text-xs">
									{step.description}
								</p>
							)}
						</div>
						{step.done ? null : <StepAction step={step} />}
					</li>
				))}
			</ol>
		</section>
	);
}
