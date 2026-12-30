"use client";

import { UNPAID_GRACE_DAYS } from "@alchemy/shared/billing-grace";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { PriorityBadge } from "@/components/priority-badge";
import { StatusLink } from "@/components/status/status-link";
import { supportEmailHref } from "@/lib/priority-support";
import { routes } from "@/lib/routes";
import { statusPageLink } from "@/lib/status";
import { hasContactChannel, supportChannels } from "@/lib/support";
import { useFeatures } from "@/lib/use-billing";
import { usePriorityMarked } from "@/lib/use-priority-support";

/** Symptom-first fixes (v5 H8); the docs troubleshooting guide goes deeper. */
const TROUBLESHOOTING = [
	{
		fix: "Copy the address from the Connect card again and compare it with the one your players use. Make sure the game is running (not just the machine) and that you use the right port.",
		symptom: "Players can't connect",
	},
	{
		fix: "Counter-Strike 2 needs a Steam Game Server Login Token for internet play; without one the server is LAN-only. Add it under Settings → Startup variables.",
		symptom: "CS2 server can't be joined over the internet",
	},
	{
		fix: "Open the Console tab and read the last lines before the crash. Recently added mods or plugins are the usual cause; remove them in the Files tab and start again.",
		symptom: "The game keeps crashing",
	},
	{
		fix: "The first boot downloads the game, which can take up to half an hour for CS2. If the progress stops for a long time, use Retry deployment on the server page.",
		symptom: "Stuck installing or provisioning",
	},
	{
		fix: "Minecraft servers need the Minecraft EULA accepted before they start. Accept it in the banner on the server page.",
		symptom: "Minecraft server won't start",
	},
	{
		fix: "Redeploy the server from Settings to update its agent; your files are kept.",
		symptom: "“Agent outdated” message",
	},
	{
		fix: `Open the billing portal from your server list to update your card or download invoices. A server whose payment stopped is suspended and comes back once it is paid. If it stays unpaid for ${UNPAID_GRACE_DAYS} days it is deleted; we email you before that.`,
		symptom: "Payment failed or server suspended",
	},
] as const;

const ROW =
	"flex items-center justify-between gap-3 py-3 text-sm transition-colors hover:text-muted-foreground";

export function SupportView() {
	const features = useFeatures();
	const channels = supportChannels(features);
	// The outward arrow marks another site; our own /status page has none.
	const statusElsewhere = statusPageLink(features).external;
	// Add-ons wave: a priority support account's e-mail carries the mark.
	const priority = usePriorityMarked();
	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
			<h1 className="font-semibold text-3xl tracking-[-0.03em]">Support</h1>
			<p className="mt-2 text-muted-foreground text-sm">
				Use <strong className="font-medium text-foreground">Get help</strong> on
				a server page to copy a diagnostics block for your message.
			</p>

			<ul className="mt-8 divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
				{channels.email ? (
					<li>
						<a
							className={ROW}
							href={supportEmailHref(channels.email, priority)}
						>
							<span>
								Email
								{priority ? <PriorityBadge /> : null}
							</span>
							<span className="text-muted-foreground">{channels.email}</span>
						</a>
					</li>
				) : null}
				{channels.discordUrl ? (
					<li>
						<a
							className={ROW}
							href={channels.discordUrl}
							rel="noopener noreferrer"
							target="_blank"
						>
							Community Discord
							<ArrowUpRight
								aria-hidden
								className="size-4 text-muted-foreground"
							/>
						</a>
					</li>
				) : null}
				<li>
					<StatusLink className={ROW}>
						Platform status
						{statusElsewhere ? (
							<ArrowUpRight
								aria-hidden
								className="size-4 text-muted-foreground"
							/>
						) : null}
					</StatusLink>
				</li>
				{channels.troubleshootingUrl ? (
					<li>
						<a className={ROW} href={channels.troubleshootingUrl}>
							Troubleshooting guide
						</a>
					</li>
				) : null}
			</ul>
			{hasContactChannel(channels) ? null : (
				<p className="mt-3 text-[13px] text-muted-foreground">
					Contact details are listed in the{" "}
					<Link
						className="underline underline-offset-2"
						href={routes.legal("terms")}
					>
						Terms of Service
					</Link>
					.
				</p>
			)}

			<h2 className="mt-12 font-semibold text-xl tracking-[-0.02em]">
				Common problems
			</h2>
			<dl className="mt-4 divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
				{TROUBLESHOOTING.map((item) => (
					<div
						className="grid gap-1 py-4 sm:grid-cols-[14rem_1fr] sm:gap-6"
						key={item.symptom}
					>
						<dt className="font-medium text-sm">{item.symptom}</dt>
						<dd className="text-muted-foreground text-sm">{item.fix}</dd>
					</div>
				))}
			</dl>
		</div>
	);
}
