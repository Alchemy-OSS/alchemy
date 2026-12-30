"use client";

import { formatCents } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { CreditCard, Loader2, Puzzle } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/errors";
import { formatRate } from "@/lib/format";
import { fastDlOffered } from "@/lib/panel/fastdl";
import { generalVariables, groupVariables } from "@/lib/panel/mods";
import { billingPeriodText } from "@/lib/panel/settings-plan";
import { variableSearchText } from "@/lib/panel/settings-variables";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import { AddonsCard } from "./addons-card";
import { AgentUpdateCard } from "./agent-update-card";
import { AutoHibernateCard } from "./auto-hibernate-card";
import { DangerZone } from "./danger-zone";
import { DomainsCard } from "./domains-card";
import { FastDlCard } from "./fast-dl-card";
import { GeneralCard } from "./general-card";
import { JavaRuntimeCard } from "./java-runtime-card";
import { MembersCard } from "./members-card";
import { MembershipCard } from "./membership-card";
import { NotificationsCard } from "./notifications-card";
import { PlanCard } from "./plan-card";
import { PortsCard } from "./ports-card";
import { PublicStatusCard } from "./public-status-card";
import { SettingsDraftsProvider, UnsavedChangesBar } from "./settings-drafts";
import {
	SettingsIndex,
	SettingsSearchProvider,
	SettingsSection,
	useSettingsIndex,
} from "./settings-index";
import { SettingsNoMatch } from "./settings-no-match";
import { SftpCard } from "./sftp-card";
import { SteamUpdatesCard } from "./steam-updates-card";
import { VariablesCard } from "./variables-card";
import { VersionCard } from "./version-card";
import { WakeLinkCard } from "./wake-link-card";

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
					{billingPeriodText(server.billing, formatDateTime)}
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
			version: fastDlOffered(game.id)
				? ["fastdl fast downloads custom maps sv_downloadurl"]
				: [],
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
								<FastDlCard />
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
							<WakeLinkCard />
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
					{isOwner || can("members") ? (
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
