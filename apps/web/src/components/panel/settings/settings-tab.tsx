"use client";

import { gameCountsPlayers } from "@alchemy/shared/games";
import { formatCents, serverLimits } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { CreditCard, Loader2, Puzzle } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { READY_IN } from "@/lib/copy";
import { errorMessage } from "@/lib/errors";
import { formatRate } from "@/lib/format";
import { generalVariables, groupVariables } from "@/lib/panel/mods";
import { variableSearchText } from "@/lib/panel/settings-variables";
import { autoWakeBlockedReason } from "@/lib/static-ip";
import { useWakerAvailable } from "@/lib/use-billing";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import { AddonsCard } from "./addons-card";
import { AdvancedRow } from "./advanced-row";
import { AgentUpdateCard } from "./agent-update-card";
import { DangerZone } from "./danger-zone";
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
	SettingsSearchProvider,
	SettingsSection,
	useSettingsIndex,
} from "./settings-index";
import { SettingsNoMatch } from "./settings-no-match";
import { SftpCard } from "./sftp-card";
import { SteamUpdatesCard } from "./steam-updates-card";
import { useServerUpdate } from "./use-server-update";
import { VariablesCard } from "./variables-card";
import { VersionCard } from "./version-card";

const MIN_IDLE = 5;
const MAX_IDLE = 1440;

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
						{formatRate(plan.priceHourlyCents)}/h. Wake it from here, your
						server list or the app.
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
							sleep from here, your server list, the app or a schedule.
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
	const formatDateTime = useFormatDateTime();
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

/**
 * On an adopted server the game keeps its own setup (#94): point to its
 * config files instead of offering startup variables that would not apply.
 */
function AdoptedSettingsNote() {
	const { basePath, can } = usePanel();
	return (
		<p className="px-1 text-muted-foreground text-xs">
			This server was set up outside Alchemy, so its game settings live in its
			own config files
			{can("files.read") ? (
				<>
					{" "}
					in the{" "}
					<Link
						className="underline underline-offset-2 hover:text-foreground"
						href={`${basePath}/files` as Route}
					>
						Files tab
					</Link>
				</>
			) : null}
			. It never sleeps and is not billed here.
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
	// An adopted server's game reads its own config files and service (#94):
	// only name, status page, notifications, SFTP and members apply to it.
	const adopted = server.adopted === true;
	const managed = canSettings && !adopted;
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
					{searching || adopted ? null : <AgentUpdateCard />}
					{isOwner ? null : (
						<SettingsSection id="access">
							<MembershipCard />
						</SettingsSection>
					)}
					{canSettings ? (
						<SettingsSection id="general">
							<GeneralCard key={`general-${server.name}`} />
							{adopted ? (
								<>
									<AdoptedSettingsNote />
									<SteamUpdatesCard />
								</>
							) : null}
						</SettingsSection>
					) : null}
					{managed ? (
						<>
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
						</>
					) : null}
					{canSettings ? (
						<SettingsSection id="status-page">
							<PublicStatusCard
								key={`public-${JSON.stringify(server.publicStatus ?? null)}`}
							/>
						</SettingsSection>
					) : null}
					{managed ? (
						<SettingsSection id="sleep">
							<AutoHibernateCard
								key={`hibernate-${server.autoHibernate.enabled}-${server.autoHibernate.idleMinutes}-${server.autoWake?.enabled ?? false}`}
							/>
						</SettingsSection>
					) : null}
					{canSettings ? (
						<SettingsSection id="notifications">
							<NotificationsCard />
						</SettingsSection>
					) : null}
					<SettingsSection id="sftp">
						<SftpCard />
					</SettingsSection>
					{can("billing") && !adopted ? (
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
