"use client";

import { gameCountsPlayers } from "@alchemy/shared/games";
import { formatCents, serverLimits } from "@alchemy/shared/plans";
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
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronRight,
	CreditCard,
	Loader2,
	Puzzle,
	RefreshCcw,
	Trash2,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { READY_IN } from "@/lib/copy";
import { errorMessage } from "@/lib/errors";
import { formatRate } from "@/lib/format";
import {
	type DeleteCounts,
	deleteConsequences,
} from "@/lib/panel/delete-consequences";
import { formatDateTime } from "@/lib/panel/format";
import { generalVariables, groupVariables } from "@/lib/panel/mods";
import { panelKeys } from "@/lib/panel/queries";
import { variableSearchText } from "@/lib/panel/settings-variables";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { autoWakeBlockedReason } from "@/lib/static-ip";
import { useWakerAvailable } from "@/lib/use-billing";

import { agentAvailable, usePanel } from "../panel-context";
import { AddonsCard } from "./addons-card";
import { AgentUpdateCard } from "./agent-update-card";
import { DomainsCard } from "./domains-card";
import { JavaRuntimeCard } from "./java-runtime-card";
import { MembersCard, MembershipCard } from "./members-card";
import { NotificationsCard } from "./notifications-card";
import { PlanCard } from "./plan-card";
import { PortsCard } from "./ports-card";
import { PublicStatusCard } from "./public-status-card";
import {
	SettingsDraftsProvider,
	UnsavedChangesBar,
	useSettingsDraft,
} from "./settings-drafts";
import {
	SettingsIndex,
	SettingsNoMatch,
	SettingsSearchProvider,
	SettingsSection,
	useSettingsIndex,
} from "./settings-index";
import { SftpCard } from "./sftp-card";
import { SteamUpdatesCard } from "./steam-updates-card";
import { useServerUpdate } from "./use-server-update";
import { VariablesCard } from "./variables-card";
import { VersionCard } from "./version-card";

const MIN_IDLE = 5;
const MAX_IDLE = 1440;

/** Identifiers support may ask for (v4 U9: out of the main copy). */
function AdvancedRow() {
	const { server } = usePanel();
	return (
		<Collapsible>
			<CollapsibleTrigger className="group inline-flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground">
				<ChevronRight className="size-3 transition-transform group-data-[panel-open]:rotate-90" />
				Advanced
			</CollapsibleTrigger>
			<CollapsibleContent>
				<dl className="mt-2 grid gap-1 text-xs sm:grid-cols-[7rem_1fr]">
					<dt className="text-muted-foreground">Server ID</dt>
					<dd className="flex items-center gap-1">
						<code className="font-mono">{server.id}</code>
						<CopyButton label="Copy server ID" value={server.id} />
					</dd>
					<dt className="text-muted-foreground">Stage</dt>
					<dd>
						<code className="font-mono">gs-{server.slug}</code>
					</dd>
				</dl>
			</CollapsibleContent>
		</Collapsible>
	);
}

function GeneralCard() {
	const { server } = usePanel();
	const id = useId();
	const [name, setName] = useState(server.name);
	const mutation = useServerUpdate("Server renamed");
	const trimmed = name.trim();
	const invalid = trimmed.length < 2 || trimmed.length > 48;
	const dirty = trimmed !== server.name;
	useSettingsDraft({
		dirty,
		discard: () => {
			const previous = name;
			setName(server.name);
			return () => setName(previous);
		},
		id: "general",
		invalid,
		label: "General",
		pending: mutation.isPending,
		save: async () => {
			await mutation.mutateAsync({ name: trimmed });
		},
	});
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	// Enter in the field saves this card; the bar saves everything.
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (dirty && !invalid && !mutation.isPending) {
				mutation.mutate({ name: trimmed });
			}
		},
		[dirty, invalid, mutation, trimmed]
	);
	return (
		<Card>
			<form onSubmit={onSubmit}>
				<CardHeader>
					<CardTitle>General</CardTitle>
					<CardDescription>
						The name only you and your members see.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-4 pt-4">
					<div className="grid max-w-md gap-1.5">
						<Label htmlFor={id}>Display name</Label>
						<Input
							aria-invalid={invalid}
							id={id}
							maxLength={48}
							onChange={onChange}
							value={name}
						/>
						{invalid ? (
							<p className="text-destructive text-xs">
								Use 2 to 48 characters.
							</p>
						) : null}
					</div>
					<AdvancedRow />
				</CardContent>
			</form>
		</Card>
	);
}

function AutoHibernateCard() {
	const { server, plan, can, game } = usePanel();
	const switchId = useId();
	const wakeId = useId();
	const minutesId = useId();
	const wakerAvailable = useWakerAvailable(server.location);
	const savedWake = server.autoWake?.enabled ?? false;
	const [enabled, setEnabled] = useState(server.autoHibernate.enabled);
	const [autoWake, setAutoWake] = useState(savedWake);
	const [minutes, setMinutes] = useState(
		String(server.autoHibernate.idleMinutes)
	);
	const mutation = useServerUpdate("Auto-sleep settings saved");
	const forcedIdle = serverLimits(
		plan,
		Boolean(server.trial)
	).forcedIdleMinutes;
	const parsed = Number(minutes);
	const valid =
		Number.isInteger(parsed) && parsed >= MIN_IDLE && parsed <= MAX_IDLE;
	const hibernateDirty =
		enabled !== server.autoHibernate.enabled ||
		parsed !== server.autoHibernate.idleMinutes;
	// v5 B2: auto-wake needs the Static IP add-on; trials never wake on connect.
	const wakeBlocked = autoWakeBlockedReason(server);
	// Games without wake-on-connect (generic family) get no wake toggle.
	const showWake = wakerAvailable && !server.trial && game.wakeOnConnect;
	const countsPlayers = gameCountsPlayers(game);
	const wakeDirty = showWake && wakeBlocked === null && autoWake !== savedWake;
	const dirty = hibernateDirty || wakeDirty;
	const input = useMemo(
		() => ({
			...(hibernateDirty
				? { autoHibernate: { enabled, idleMinutes: parsed } }
				: {}),
			...(wakeDirty ? { autoWake: { enabled: autoWake } } : {}),
		}),
		[autoWake, enabled, hibernateDirty, parsed, wakeDirty]
	);
	useSettingsDraft({
		dirty,
		discard: () => {
			const previous = { autoWake, enabled, minutes };
			setEnabled(server.autoHibernate.enabled);
			setAutoWake(savedWake);
			setMinutes(String(server.autoHibernate.idleMinutes));
			return () => {
				setEnabled(previous.enabled);
				setAutoWake(previous.autoWake);
				setMinutes(previous.minutes);
			};
		},
		id: "sleep",
		invalid: !valid,
		label: "Auto-sleep",
		pending: mutation.isPending,
		save: async () => {
			await mutation.mutateAsync(input);
		},
	});
	const onMinutes = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setMinutes(event.target.value),
		[]
	);
	const onSwitch = useCallback((checked: boolean) => setEnabled(checked), []);
	const onWakeSwitch = useCallback(
		(checked: boolean) => setAutoWake(checked),
		[]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (valid && dirty && !mutation.isPending) {
				mutation.mutate(input);
			}
		},
		[dirty, input, mutation, valid]
	);
	return (
		<Card>
			<form onSubmit={onSubmit}>
				<CardHeader>
					<CardTitle>Auto-sleep</CardTitle>
					<CardDescription>
						When nobody is online, the server saves the world and turns off.
						Your files are kept. On usage billing a sleeping server costs{" "}
						{formatRate(plan.priceHibernatedHourlyCents)}/h instead of{" "}
						{formatRate(plan.priceHourlyCents)}/h. Wake it from here, the
						dashboard or the app.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-4 pt-4">
					<div className="flex items-center gap-3">
						<Switch
							checked={enabled || forcedIdle !== null}
							disabled={forcedIdle !== null}
							id={switchId}
							onCheckedChange={onSwitch}
						/>
						<Label htmlFor={switchId}>Sleep when empty</Label>
					</div>
					{countsPlayers ? null : (
						<p className="text-muted-foreground text-xs">
							{game.shortName} does not report how many players are online, so
							the server does not go to sleep on its own when idle. Put it to
							sleep from here, the dashboard, the app or a schedule.
						</p>
					)}
					{forcedIdle === null ? null : (
						<p className="text-muted-foreground text-xs">
							On this plan the server sleeps after {forcedIdle} minutes with
							nobody online. Upgrade to choose your own.
						</p>
					)}
					<div className="grid max-w-md gap-1.5">
						<Label htmlFor={minutesId}>
							Minutes with nobody online before it sleeps
						</Label>
						<Input
							aria-invalid={!valid}
							disabled={!enabled || forcedIdle !== null}
							id={minutesId}
							inputMode="numeric"
							max={MAX_IDLE}
							min={MIN_IDLE}
							onChange={onMinutes}
							type="number"
							value={minutes}
						/>
						{valid ? null : (
							<p className="text-destructive text-xs">
								Between {MIN_IDLE} and {MAX_IDLE} minutes.
							</p>
						)}
					</div>
					{showWake ? (
						<div className="flex items-start gap-3 pt-4">
							<Switch
								aria-describedby={`${wakeId}-hint`}
								checked={autoWake && wakeBlocked === null}
								disabled={wakeBlocked !== null}
								id={wakeId}
								onCheckedChange={onWakeSwitch}
							/>
							<div className="grid gap-0.5">
								<Label htmlFor={wakeId}>Wake when a player joins</Label>
								<span
									className="text-muted-foreground text-xs"
									id={`${wakeId}-hint`}
								>
									{wakeBlocked ?? (
										<>
											While asleep, players see "Sleeping, join to wake".
											Joining wakes the server. It is ready in {READY_IN}.
										</>
									)}
								</span>
								{wakeBlocked && can("billing") ? (
									<a
										className="text-xs underline underline-offset-2 hover:text-foreground"
										href="#static-ip"
									>
										Add a static IP
									</a>
								) : null}
							</div>
						</div>
					) : null}
				</CardContent>
			</form>
		</Card>
	);
}

function BillingCard() {
	const { server, plan } = usePanel();
	const [opening, setOpening] = useState(false);
	const openPortal = useCallback(async () => {
		setOpening(true);
		try {
			const { error } = await authClient.customer.portal();
			if (error) {
				toast.error(error.message ?? "Could not open the billing portal");
			}
		} catch (error) {
			toast.error(errorMessage(error, "Could not open the billing portal"));
		} finally {
			setOpening(false);
		}
	}, []);
	let modeLabel = "Free";
	if (server.billing.mode === "subscription") {
		modeLabel = `${formatCents(plan.priceMonthlyCents)}/month subscription`;
	} else if (server.billing.mode === "usage") {
		modeLabel = `Usage based · ${formatRate(plan.priceHourlyCents)}/h running`;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Billing</CardTitle>
				<CardDescription>
					{plan.name} plan · {modeLabel}
					{server.billing.currentPeriodEnd
						? ` · renews ${formatDateTime(server.billing.currentPeriodEnd)}`
						: ""}
				</CardDescription>
			</CardHeader>
			{server.billing.mode === "free" ? null : (
				<CardFooter>
					<Button disabled={opening} onClick={openPortal} variant="outline">
						{opening ? <Loader2 className="animate-spin" /> : <CreditCard />}
						Manage billing
					</Button>
				</CardFooter>
			)}
		</Card>
	);
}

function ReinstallAction() {
	const { server } = usePanel();
	const [open, setOpen] = useState(false);
	const [wipe, setWipe] = useState(false);
	const checkboxId = useId();
	const mutation = useMutation({
		mutationFn: () => api.reinstall(server.id, wipe),
		onError: (error) => toast.error(`Reinstall failed: ${errorMessage(error)}`),
		onSuccess: () => {
			toast.success(
				wipe ? "Reinstalling with a clean data folder" : "Reinstalling"
			);
			setOpen(false);
			setWipe(false);
		},
	});
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!mutation.isPending) {
				setOpen(next);
			}
		},
		[mutation.isPending]
	);
	const openDialog = useCallback(() => setOpen(true), []);
	const onWipe = useCallback((checked: boolean) => setWipe(checked), []);
	const confirm = useCallback(() => mutation.mutate(), [mutation]);
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Reinstall game</p>
				<p className="text-muted-foreground text-xs">
					Installs the game again from scratch. You can also choose to wipe all
					game data.
				</p>
				{server.agentConnected ? null : (
					<p className="text-muted-foreground text-xs">
						Only works while we can reach the server. If setup failed, use Retry
						deployment on the panel instead.
					</p>
				)}
			</div>
			<Button
				disabled={!server.agentConnected}
				onClick={openDialog}
				variant="outline"
			>
				<RefreshCcw /> Reinstall
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Reinstall {server.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							The server stops and the game files are installed again. Your
							worlds and files stay unless you tick Wipe data.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<div className="flex items-start gap-2">
						<Checkbox checked={wipe} id={checkboxId} onCheckedChange={onWipe} />
						<Label className="grid gap-0.5" htmlFor={checkboxId}>
							<span>Wipe data</span>
							<span className="font-normal text-muted-foreground text-xs">
								Permanently deletes worlds, settings, plugins and maps.
							</span>
						</Label>
					</div>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={mutation.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={mutation.isPending}
							onClick={confirm}
							variant={wipe ? "destructive" : "default"}
						>
							{mutation.isPending ? <Loader2 className="animate-spin" /> : null}
							{wipe ? "Wipe & reinstall" : "Reinstall"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/** Real counts for the delete confirmation, loaded only while it is open. */
function useDeleteCounts(open: boolean): DeleteCounts {
	const { server, can, isOwner } = usePanel();
	const backups = useQuery({
		enabled: open && can("backups") && agentAvailable(server),
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
	});
	const schedules = useQuery({
		enabled: open && can("schedules"),
		queryFn: () => api.schedules.list(server.id),
		queryKey: panelKeys.schedules(server.id),
	});
	const members = useQuery({
		enabled: open && isOwner,
		queryFn: () => api.members.list(server.id),
		queryKey: panelKeys.members(server.id),
	});
	return {
		backups: backups.data?.backups.length ?? null,
		invites: members.data
			? members.data.invites.filter((invite) => invite.status === "pending")
					.length
			: null,
		members: members.data
			? members.data.members.filter((member) => member.role !== "owner").length
			: null,
		schedules: schedules.data?.schedules.length ?? null,
	};
}

function DeleteAction() {
	const { server } = usePanel();
	const router = useRouter();
	const queryClient = useQueryClient();
	const inputId = useId();
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState("");
	const counts = useDeleteCounts(open);
	const consequences = deleteConsequences(
		counts,
		server.billing.mode !== "free"
	);
	const mutation = useMutation({
		mutationFn: () => api.deleteServer(server.id),
		onError: (error) => toast.error(`Delete failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData(queryKeys.server(server.id), next);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(`${server.name} is being deleted`);
			setOpen(false);
			router.push(routes.dashboard);
		},
	});
	const matches = typed.trim() === server.name;
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!mutation.isPending) {
				setOpen(next);
				setTyped("");
			}
		},
		[mutation.isPending]
	);
	const openDialog = useCallback(() => setOpen(true), []);
	const onTyped = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setTyped(event.target.value),
		[]
	);
	// A form, so Enter in the name field confirms (v3 U11).
	const onSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (matches && !mutation.isPending) {
				mutation.mutate();
			}
		},
		[matches, mutation]
	);
	const deleting = server.status === "deleting" || server.status === "deleted";
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Delete server</p>
				<p className="text-muted-foreground text-xs">
					Cancels billing and removes the server, its files, address and
					backups. This cannot be undone.
				</p>
			</div>
			<Button disabled={deleting} onClick={openDialog} variant="destructive">
				<Trash2 /> Delete
			</Button>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<form className="grid gap-4" onSubmit={onSubmit}>
						<AlertDialogHeader>
							<AlertDialogTitle>Delete {server.name} forever?</AlertDialogTitle>
							<AlertDialogDescription render={<div />}>
								<ul className="list-disc space-y-1 pl-4 text-left">
									{consequences.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							</AlertDialogDescription>
						</AlertDialogHeader>
						<div className="grid gap-1.5">
							<Label htmlFor={inputId}>
								Type <span className="font-semibold">{server.name}</span> to
								confirm
							</Label>
							<Input
								autoCapitalize="off"
								autoComplete="off"
								autoCorrect="off"
								autoFocus
								id={inputId}
								onChange={onTyped}
								spellCheck={false}
								value={typed}
							/>
						</div>
						<AlertDialogFooter>
							<AlertDialogCancel disabled={mutation.isPending} type="button">
								Cancel
							</AlertDialogCancel>
							<AlertDialogAction
								disabled={!matches || mutation.isPending}
								type="submit"
								variant="destructive"
							>
								{mutation.isPending ? (
									<Loader2 className="animate-spin" />
								) : null}
								Delete server
							</AlertDialogAction>
						</AlertDialogFooter>
					</form>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

function DangerZone() {
	const { can } = usePanel();
	const canReinstall = can("power");
	const canDelete = can("delete");
	if (!(canReinstall || canDelete)) {
		return null;
	}
	return (
		<Card className="bg-destructive/8">
			<CardHeader>
				<CardTitle className="text-destructive">Danger zone</CardTitle>
			</CardHeader>
			<CardContent className="grid gap-6 py-4">
				{canReinstall ? <ReinstallAction /> : null}
				{canDelete ? <DeleteAction /> : null}
			</CardContent>
		</Card>
	);
}

/** Pointer to the Mods tab for workshop / modpack variables (kept out of here). */
function GroupedVariablesHint() {
	const { game, basePath, can } = usePanel();
	const workshop = groupVariables(game, "workshop").length > 0;
	const modpack = groupVariables(game, "modpack").length > 0;
	if (!((workshop || modpack) && can("mods"))) {
		return null;
	}
	return (
		<p className="flex items-center gap-1.5 px-1 text-muted-foreground text-xs">
			<Puzzle className="size-3.5" />
			{workshop ? "Steam Workshop maps" : "Modpacks"} are configured in the{" "}
			<Link
				className="underline underline-offset-2 hover:text-foreground"
				href={`${basePath}/mods` as Route}
			>
				Mods tab
			</Link>
			.
		</p>
	);
}

/** Words the "Find a setting" box matches besides the section names. */
function useSearchTerms(): Record<string, string[]> {
	const { server, game } = usePanel();
	return useMemo(
		() => ({
			address: [server.subdomain ?? ""],
			general: [server.name, server.id],
			ports: (server.extraPorts ?? []).map(
				(port) => `${port.label} ${port.port}`
			),
			variables: generalVariables(game).map(variableSearchText),
		}),
		[game, server.extraPorts, server.id, server.name, server.subdomain]
	);
}

function SettingsSections() {
	const { server, can, isOwner } = usePanel();
	const canSettings = can("settings");
	const index = useSettingsIndex(useSearchTerms());
	const { setQuery } = index;
	const clearSearch = useCallback(() => setQuery(""), [setQuery]);
	const searching = index.query.trim() !== "";
	return (
		<SettingsSearchProvider matched={index.matched} query={index.query}>
			<div className="grid gap-4 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
				<SettingsIndex index={index} />
				<div
					className="grid min-w-0 content-start gap-4"
					ref={index.containerRef}
				>
					{searching ? null : <AgentUpdateCard />}
					{isOwner ? null : (
						<SettingsSection id="access">
							<MembershipCard />
						</SettingsSection>
					)}
					{canSettings ? (
						<>
							<SettingsSection id="general">
								<GeneralCard key={`general-${server.name}`} />
							</SettingsSection>
							<SettingsSection id="version">
								<VersionCard />
								<JavaRuntimeCard />
								<SteamUpdatesCard />
							</SettingsSection>
							<SettingsSection id="variables">
								<VariablesCard />
								<GroupedVariablesHint />
							</SettingsSection>
							<SettingsSection id="address">
								<DomainsCard />
							</SettingsSection>
							<SettingsSection id="ports">
								<PortsCard
									key={`ports-${(server.extraPorts ?? []).map((p) => `${p.port}/${p.protocol}`).join(",")}`}
								/>
							</SettingsSection>
							<SettingsSection id="status-page">
								<PublicStatusCard
									key={`public-${JSON.stringify(server.publicStatus ?? null)}`}
								/>
							</SettingsSection>
							<SettingsSection id="sleep">
								<AutoHibernateCard
									key={`hibernate-${server.autoHibernate.enabled}-${server.autoHibernate.idleMinutes}-${server.autoWake?.enabled ?? false}`}
								/>
							</SettingsSection>
							<SettingsSection id="notifications">
								<NotificationsCard />
							</SettingsSection>
						</>
					) : null}
					<SettingsSection id="sftp">
						<SftpCard />
					</SettingsSection>
					{can("billing") ? (
						<>
							<SettingsSection id="plan">
								<PlanCard />
							</SettingsSection>
							<SettingsSection id="static-ip">
								<AddonsCard />
							</SettingsSection>
							<SettingsSection id="billing">
								<BillingCard />
							</SettingsSection>
						</>
					) : null}
					{isOwner ? (
						<SettingsSection id="members">
							<MembersCard />
						</SettingsSection>
					) : null}
					<SettingsSection id="danger">
						<DangerZone />
					</SettingsSection>
					{searching && index.results.length === 0 ? (
						<SettingsNoMatch onClear={clearSearch} query={index.query} />
					) : null}
					<UnsavedChangesBar onJump={index.jump} />
				</div>
			</div>
		</SettingsSearchProvider>
	);
}

export function SettingsTab() {
	return (
		<SettingsDraftsProvider>
			<SettingsSections />
		</SettingsDraftsProvider>
	);
}
