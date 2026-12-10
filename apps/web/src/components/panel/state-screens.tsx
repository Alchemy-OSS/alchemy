"use client";

import { type GameServerDto, hasStaticIp } from "@alchemy/shared/api";
import {
	PERMISSION_LABELS,
	type Permission,
} from "@alchemy/shared/permissions";
import { formatCents } from "@alchemy/shared/plans";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import {
	Activity,
	AlertTriangle,
	CloudOff,
	CreditCard,
	HardDrive,
	LifeBuoy,
	Loader2,
	Lock,
	RefreshCw,
	ServerCrash,
	Sunrise,
	Trash2,
	WifiOff,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { type ReactNode, useCallback } from "react";
import { LogoMark } from "@/components/logo";
import { StatusLink } from "@/components/status/status-link";
import { READY_IN } from "@/lib/copy";
import { formatRelativeTime } from "@/lib/format";
import { diskBannerView } from "@/lib/panel/live-state";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { pendingServerPlan } from "@/lib/plans-view";
import { routes } from "@/lib/routes";
import { PROVISION_STEPS, provisionStepIndex } from "@/lib/server-status";
import { trialHoursUsedUp } from "@/lib/trial";
import { useBillingEnabled, useWakerAvailable } from "@/lib/use-billing";
import { useCompleteCheckout } from "@/lib/use-checkout";

import { agentAvailable, usePanel } from "./panel-context";
import { usePanelActions } from "./use-panel-actions";

/** v5 H8: from a failure screen to the support page (channels + troubleshooting). */
function HelpLink() {
	return (
		<Button
			nativeButton={false}
			render={<Link href={routes.support} />}
			variant="ghost"
		>
			<LifeBuoy /> Get help
		</Button>
	);
}

/** v6 M16: is it us? The platform status page from failure and offline screens. */
function PlatformStatusLink() {
	return (
		<Button nativeButton={false} render={<StatusLink />} variant="ghost">
			<Activity /> Platform status
		</Button>
	);
}

function ScreenFrame({
	icon,
	title,
	children,
	actions,
	tone = "default",
}: {
	icon: ReactNode;
	title: string;
	children: ReactNode;
	actions?: ReactNode;
	tone?: "default" | "danger" | "info";
}) {
	return (
		<section className="flex flex-col items-center gap-4 px-6 py-16 text-center">
			<div
				className={cn(
					"[&_svg]:size-5",
					tone === "danger" ? "text-destructive" : "text-muted-foreground"
				)}
			>
				{icon}
			</div>
			<div className="max-w-md space-y-1.5">
				<h2 className="font-semibold text-lg tracking-tight">{title}</h2>
				<div className="text-muted-foreground text-sm leading-relaxed">
					{children}
				</div>
			</div>
			{actions ? (
				<div className="flex flex-wrap items-center justify-center gap-2">
					{actions}
				</div>
			) : null}
		</section>
	);
}

export function HibernatedScreen() {
	const { server, plan, can } = usePanel();
	const billingEnabled = useBillingEnabled();
	const wakerAvailable = useWakerAvailable(server.location);
	const exhausted = trialHoursUsedUp(server);
	const autoWake =
		wakerAvailable && (server.autoWake?.enabled ?? false) && !exhausted;
	const { wake } = usePanelActions(server);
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
	} else if (can("power")) {
		actions = (
			<Button
				disabled={wake.isPending || exhausted}
				onClick={onWake}
				size="lg"
				title={exhausted ? "Free hours used up: upgrade to wake" : undefined}
			>
				{wake.isPending ? <Loader2 className="animate-spin" /> : <Sunrise />}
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
				{hasStaticIp(server)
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

export function PendingPaymentScreen() {
	const { server, can } = usePanel();
	const checkout = useCompleteCheckout(server.id);
	const onCheckout = useCallback(() => checkout.mutate(), [checkout]);
	const canPay = can("billing");
	return (
		<ScreenFrame
			actions={
				<>
					<Button
						nativeButton={false}
						render={<Link href={routes.dashboard} />}
						variant="outline"
					>
						Back to dashboard
					</Button>
					{canPay ? (
						<Button disabled={checkout.isPending} onClick={onCheckout}>
							{checkout.isPending ? (
								<Loader2 className="animate-spin" />
							) : (
								<CreditCard />
							)}
							Complete payment
						</Button>
					) : null}
				</>
			}
			icon={<CreditCard className="size-6" />}
			title="Waiting for payment"
		>
			<p>
				We haven't received a payment confirmation for this server yet. If you
				just completed checkout, this page updates automatically within a few
				seconds.
				{canPay
					? " If you closed the checkout, reopen it with Complete payment."
					: " The owner needs to complete the checkout."}
			</p>
		</ScreenFrame>
	);
}

/** Full-page notice for a tab the user has no permission for (F5). */
export function NoPermissionScreen({
	permission,
}: {
	permission: Permission | "owner";
}) {
	const { basePath } = usePanel();
	const label =
		permission === "owner" ? "Owner" : PERMISSION_LABELS[permission].label;
	return (
		<ScreenFrame
			actions={
				<Button
					nativeButton={false}
					render={<Link href={basePath as Route} />}
					variant="outline"
				>
					Back to overview
				</Button>
			}
			icon={<Lock className="size-6" />}
			title="You don't have access to this"
		>
			<p>
				{permission === "owner"
					? "Only the server owner can use this page."
					: `This needs the "${label}" permission. Ask the server owner to grant it.`}
			</p>
		</ScreenFrame>
	);
}

/** Render children only with `permission` (UI only; the API enforces it too). */
export function PermissionGate({
	permission,
	children,
}: {
	permission: Permission;
	children: ReactNode;
}) {
	const { can } = usePanel();
	if (!can(permission)) {
		return <NoPermissionScreen permission={permission} />;
	}
	return children;
}

export function ProvisioningScreen() {
	const { server } = usePanel();
	const { install } = useServerSocket();
	const current = provisionStepIndex(server.status);
	return (
		<ScreenFrame
			icon={<Loader2 className="size-6 animate-spin" />}
			title="Setting up your server"
		>
			<ol className="mx-auto mt-2 max-w-sm space-y-2 text-left">
				{PROVISION_STEPS.map((step, index) => {
					const done = index < current;
					const active = index === current;
					return (
						<li className="flex items-center gap-2" key={step.status}>
							<span
								className={cn(
									"flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] tabular-nums",
									done && "border-foreground bg-foreground text-background",
									active && "border-foreground text-foreground"
								)}
							>
								{active ? (
									<Loader2 className="size-3 animate-spin" />
								) : (
									index + 1
								)}
							</span>
							<span className={cn(active && "font-medium text-foreground")}>
								{step.label}
							</span>
						</li>
					);
				})}
			</ol>
			{install ? (
				<p className="mt-3 tabular-nums">
					{install.message} · {Math.round(install.progress * 100)}%
				</p>
			) : null}
			{server.statusMessage ? (
				<p className="mt-3">{server.statusMessage}</p>
			) : null}
		</ScreenFrame>
	);
}

export function SuspendedScreen() {
	return (
		<ScreenFrame
			actions={
				<Button nativeButton={false} render={<Link href={routes.pricing} />}>
					View plans
				</Button>
			}
			icon={<CreditCard className="size-6" />}
			title="Server suspended"
			tone="danger"
		>
			<p>
				The subscription for this server has ended, so it was put to sleep and
				locked. Your files are still safe. To unlock it, renew billing under
				Settings, Manage billing.
			</p>
		</ScreenFrame>
	);
}

/**
 * Redeploy is only accepted while the server should be running. `desiredState`
 * isn't part of GameServerDto yet; when absent, show the action and let the
 * server reject it (409 invalid_state, surfaced as a toast).
 */
function wantsRunning(server: GameServerDto): boolean {
	const { desiredState } = server as { desiredState?: string };
	return desiredState === undefined || desiredState === "running";
}

/** Re-runs provisioning via POST /servers/:id/redeploy (works without an agent). */
function RetryDeployButton({
	variant = "default",
}: {
	variant?: "default" | "outline";
}) {
	const { server } = usePanel();
	const { redeploy } = usePanelActions(server);
	const onRedeploy = useCallback(() => redeploy.mutate(), [redeploy]);
	return (
		<Button
			disabled={redeploy.isPending}
			onClick={onRedeploy}
			variant={variant}
		>
			{redeploy.isPending ? (
				<Loader2 className="animate-spin" />
			) : (
				<RefreshCw />
			)}
			Retry deployment
		</Button>
	);
}

export function ErrorScreen() {
	const { server, basePath } = usePanel();
	const canRedeploy = wantsRunning(server);
	return (
		<ScreenFrame
			actions={
				<>
					{canRedeploy ? <RetryDeployButton /> : null}
					<Button
						nativeButton={false}
						render={<Link href={`${basePath}/settings` as Route} />}
						variant="outline"
					>
						Open settings
					</Button>
					<HelpLink />
					<PlatformStatusLink />
				</>
			}
			icon={<ServerCrash className="size-6" />}
			title="Something went wrong"
			tone="danger"
		>
			<p>
				Your server could not finish starting up, so players can't join right
				now. Retry the deployment first. If it fails again, contact support and
				send them the technical details below.
			</p>
			<TechnicalDetails
				lines={[
					server.statusMessage ?? "No error message was reported.",
					"Status: error. More in Deployments on the Overview tab.",
				]}
			/>
		</ScreenFrame>
	);
}

/** A small fold with the raw detail support needs, kept out of the main text. */
function TechnicalDetails({ lines }: { lines: readonly string[] }) {
	return (
		<details className="motion-details mt-4 text-[13px] text-muted-foreground">
			<summary className="cursor-pointer select-none rounded-sm outline-none hover:text-foreground focus-visible:underline">
				Technical details
			</summary>
			<div className="mt-2 space-y-1 break-words">
				{lines.map((line) => (
					<p key={line}>{line}</p>
				))}
			</div>
		</details>
	);
}

export function DeletedScreen() {
	const { server } = usePanel();
	const billingEnabled = useBillingEnabled();
	return (
		<ScreenFrame
			actions={
				<Button
					nativeButton={false}
					render={<Link href={routes.dashboard} />}
					variant="outline"
				>
					Back to dashboard
				</Button>
			}
			icon={
				server.status === "deleting" ? (
					<Loader2 className="size-6 animate-spin" />
				) : (
					<Trash2 className="size-6" />
				)
			}
			title={
				server.status === "deleting" ? "Deleting server…" : "Server deleted"
			}
			tone="danger"
		>
			<p>
				{server.status === "deleting"
					? `The server, its disk and its address are being removed.${billingEnabled ? " Billing has been cancelled." : ""}`
					: "This server and its data no longer exist."}
			</p>
		</ScreenFrame>
	);
}

export function UnreachableScreen() {
	const { server } = usePanel();
	const socket = useServerSocket();
	const canRedeploy = server.status === "unreachable" && wantsRunning(server);
	return (
		<ScreenFrame
			actions={
				<>
					<Button onClick={socket.reconnect} variant="outline">
						<RefreshCw />
						Retry
					</Button>
					{canRedeploy ? <RetryDeployButton /> : null}
					<HelpLink />
					<PlatformStatusLink />
				</>
			}
			icon={<WifiOff className="size-6" />}
			title={
				server.status === "unreachable"
					? "Can't reach your server"
					: "Connecting to your server…"
			}
			tone={server.status === "unreachable" ? "danger" : "default"}
		>
			<p>
				Your server stopped answering, so the console, files and stats are
				paused and players may not be able to join. This usually fixes itself
				within a few minutes, for example after a restart or a short network
				drop. If it does not, retry the deployment.
			</p>
			<TechnicalDetails
				lines={[
					server.lastSeenAt
						? `Last check-in from the server: ${formatRelativeTime(server.lastSeenAt)}.`
						: "The server has not checked in yet.",
					`Status: ${server.status}.`,
				]}
			/>
		</ScreenFrame>
	);
}

/** Pick the full-page state screen for a server that can't be managed right now (or null). */
export function stateScreenFor(server: GameServerDto): ReactNode | null {
	switch (server.status) {
		case "pending_payment":
			return <PendingPaymentScreen />;
		case "queued":
		case "provisioning":
			return <ProvisioningScreen />;
		case "hibernated":
		case "hibernating":
		case "waking":
			return <HibernatedScreen />;
		case "suspended":
			return <SuspendedScreen />;
		case "deleting":
		case "deleted":
			return <DeletedScreen />;
		case "error":
			return server.agentConnected ? null : <ErrorScreen />;
		default:
			return null;
	}
}

/**
 * Wraps tabs that need a live agent (console, files, backups). Renders the
 * matching state screen when the machine is asleep, being set up, etc.
 */
export function AgentGate({ children }: { children: ReactNode }) {
	const { server } = usePanel();
	const screen = stateScreenFor(server);
	if (screen) {
		return screen;
	}
	if (!agentAvailable(server)) {
		if (server.status === "installing") {
			return <ProvisioningScreen />;
		}
		return <UnreachableScreen />;
	}
	return children;
}

/** Thin banner shown above every tab when the live connection is degraded. */
export function ConnectionBanner() {
	const { server } = usePanel();
	const socket = useServerSocket();
	const pendingPlan = pendingServerPlan(server);
	if (pendingPlan && server.status !== "error") {
		return (
			<Alert role="status">
				<Loader2 className="animate-spin" />
				<AlertTitle>Changing plan…</AlertTitle>
				<AlertDescription>
					Moving to {pendingPlan.name}. The server goes to sleep and comes back
					on the new plan in a few minutes.
				</AlertDescription>
			</Alert>
		);
	}
	if (server.status === "unreachable") {
		return (
			<Alert variant="destructive">
				<AlertTriangle />
				<AlertTitle>Can't reach your server</AlertTitle>
				<AlertDescription>
					Your server stopped answering
					{server.lastSeenAt
						? ` (last seen ${formatRelativeTime(server.lastSeenAt)})`
						: ""}
					. The console, files and stats come back when it reconnects.
				</AlertDescription>
			</Alert>
		);
	}
	if (socket.status !== "open" && socket.reconnectAttempt > 1) {
		return (
			<Alert>
				<CloudOff />
				<AlertTitle>Live connection lost</AlertTitle>
				<AlertDescription className="flex flex-wrap items-center gap-2">
					Reconnecting (attempt {socket.reconnectAttempt})… What you see may be
					out of date.
					<Button onClick={socket.reconnect} size="xs" variant="outline">
						Retry now
					</Button>
				</AlertDescription>
			</Alert>
		);
	}
	return null;
}

/**
 * Low-disk banner (v3 H9) driven by the `disk` WS frame: warning at 85%,
 * urgent at 95%, and at 98% uploads, extraction and backups are refused.
 */
export function DiskBanner() {
	const { basePath, can } = usePanel();
	const { disk } = useServerSocket();
	const view = diskBannerView(disk);
	if (!view) {
		return null;
	}
	const links: { href: string; label: string }[] = [];
	if (can("backups")) {
		links.push({ href: `${basePath}/backups`, label: "Manage backups" });
	}
	if (can("files.read")) {
		links.push({ href: `${basePath}/files`, label: "Open files" });
	}
	if (can("billing")) {
		links.push({ href: `${basePath}/settings`, label: "Change plan" });
	}
	const danger = view.tone === "danger";
	// One line from lg up: it shows on every tab, so it must not push the
	// page down. The full sentence wraps under the title on smaller screens.
	return (
		<div
			className="flex flex-col gap-x-4 gap-y-1 rounded-lg bg-card px-3 py-2 text-sm lg:flex-row lg:items-center [&[role=alert]]:bg-destructive/8"
			role={danger ? "alert" : "status"}
		>
			<p className="flex min-w-0 flex-col gap-x-2 lg:flex-row lg:items-center">
				<span
					className={cn(
						"flex shrink-0 items-center gap-2 font-medium",
						danger && "text-destructive"
					)}
				>
					<HardDrive aria-hidden className="size-4" />
					{view.title}
				</span>
				<span
					className="min-w-0 text-muted-foreground lg:truncate"
					title={view.description}
				>
					{view.description}
				</span>
			</p>
			{links.length > 0 ? (
				<p className="flex shrink-0 flex-wrap gap-x-3 gap-y-1 lg:ml-auto">
					{links.map((link) => (
						<Link
							className="underline underline-offset-4 hover:text-muted-foreground"
							href={link.href as Route}
							key={link.href}
						>
							{link.label}
						</Link>
					))}
				</p>
			) : null}
		</div>
	);
}
