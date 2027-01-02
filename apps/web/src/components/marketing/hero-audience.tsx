"use client";

import { buttonVariants } from "@alchemy/ui/components/button";
import { BAR, SlideFrame, SlideMark } from "@alchemy/ui/components/tab-slide";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

import { type Audience, readAudience } from "@/lib/marketing-choices";
import { replaceAddress } from "@/lib/panel/address";
import { searchWith } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

/** How long the copy button says "Copied" before it goes back. */
const COPIED_MS = 4000;

/** The hash that opens the hero on the agent tab, for older links. */
const AGENT_HASH = "#for-agents";

const TABS: readonly { id: Audience; label: string }[] = [
	{ id: "humans", label: "For humans" },
	{ id: "agents", label: "For agents" },
];

export interface AgentLink {
	href: string;
	label: string;
}

/**
 * The hero's "For humans / For agents" switch. Humans get the usual buttons
 * (`humans`, rendered on the server). Agents get a one-line prompt to copy,
 * which points the agent at the docs' setup guide, and the pages an agent
 * builder reads next (MCP, API, llms.txt). The tab lives in the address
 * (`/?for=agents`), so reload, Back and Forward keep it.
 */
export function HeroAudience({
	agentLinks,
	guideUrl,
	humans,
	prompt,
}: {
	agentLinks: AgentLink[];
	guideUrl: string;
	humans: ReactNode;
	prompt: string;
}) {
	const [audience, setAudience] = useUrlParam<Audience>(
		"for",
		readAudience,
		"humans"
	);
	const [copied, setCopied] = useState(false);
	const tablist = useRef<HTMLDivElement>(null);
	const slide = useTabSlide({ onTab: setAudience, tab: audience });
	const { to } = slide;

	// A link to /#for-agents opens on the agent tab. The hash becomes
	// `?for=agents`, so picking "For humans" later is not undone by a reload.
	useEffect(() => {
		const { hash, pathname, search } = window.location;
		if (hash === AGENT_HASH) {
			replaceAddress(
				`${pathname}${searchWith(search, "for", "agents", "humans")}`
			);
		}
	}, []);

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
		return () => window.clearTimeout(timer);
	}, [copied]);

	const onTabClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			to(readAudience(event.currentTarget.dataset.audience ?? null));
		},
		[to]
	);

	// Arrow keys move between the two tabs, as in any tab list.
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent) => {
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
				return;
			}
			event.preventDefault();
			const next = audience === "humans" ? "agents" : "humans";
			to(next);
			tablist.current
				?.querySelector<HTMLButtonElement>(`[data-audience="${next}"]`)
				?.focus();
		},
		[audience, to]
	);

	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(prompt);
			setCopied(true);
		} catch {
			// No clipboard (old browser, or blocked): open the guide instead.
			window.location.assign(guideUrl);
		}
	}, [guideUrl, prompt]);

	return (
		<div className="mt-8">
			<div
				aria-label="Who is setting up"
				className={cn(BAR, "inline-flex rounded-full bg-secondary p-1")}
				onKeyDown={onKeyDown}
				ref={tablist}
				role="tablist"
			>
				{TABS.map((tab) => (
					<button
						aria-controls={`hero-${tab.id}`}
						aria-selected={audience === tab.id}
						className={cn(
							"h-8 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring max-md:transition-none",
							audience === tab.id
								? "bg-background in-data-sliding:bg-transparent font-medium text-foreground in-data-sliding:shadow-none shadow-xs dark:bg-foreground/15 dark:in-data-sliding:bg-transparent"
								: "text-muted-foreground hover:text-foreground"
						)}
						data-audience={tab.id}
						data-tab={tab.id}
						id={`hero-tab-${tab.id}`}
						key={tab.id}
						onClick={onTabClick}
						role="tab"
						tabIndex={audience === tab.id ? 0 : -1}
						type="button"
					>
						{tab.label}
					</button>
				))}
				<SlideMark
					className="top-1 h-8 rounded-full bg-background shadow-xs dark:bg-foreground/15"
					ref={slide.mark}
				/>
			</div>

			{/*
			 * From md up both panels share one grid cell, so the hero keeps
			 * its height (and its centred headline stays put) when switching.
			 * On phones the hidden panel takes no space.
			 */}
			<SlideFrame className="mt-4" ref={slide.frame} track="md:grid">
				<div
					aria-labelledby="hero-tab-humans"
					className={cn(
						"md:[grid-area:1/1]",
						audience !== "humans" && "md:invisible",
						!slide.shows("humans") && "max-md:hidden"
					)}
					data-pane="humans"
					id="hero-humans"
					inert={audience !== "humans"}
					role="tabpanel"
				>
					{humans}
				</div>

				<div
					aria-labelledby="hero-tab-agents"
					className={cn(
						"max-w-md md:[grid-area:1/1]",
						audience !== "agents" && "md:invisible",
						!slide.shows("agents") && "max-md:hidden"
					)}
					data-pane="agents"
					id="hero-agents"
					inert={audience !== "agents"}
					role="tabpanel"
				>
					<div className="rounded-2xl bg-secondary p-1.5">
						<p className="px-3 pt-2.5 pb-3 text-[15px] leading-snug">
							{prompt}
						</p>
						<div className="flex items-center justify-between gap-3 pl-3">
							<span className="text-muted-foreground text-sm leading-tight">
								Paste it into any AI agent
							</span>
							<button
								className={cn(
									buttonVariants(),
									"h-9 shrink-0 gap-1.5 rounded-full px-3.5"
								)}
								onClick={copy}
								type="button"
							>
								{copied ? <Check aria-hidden /> : <Copy aria-hidden />}
								{copied ? "Copied" : "Copy prompt"}
							</button>
						</div>
					</div>
					<span aria-live="polite" className="sr-only">
						{copied ? "Copied. Paste it into your AI agent." : ""}
					</span>
					<ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-1 text-sm">
						{agentLinks.map((link) => (
							<li key={link.href}>
								<a
									className="inline-flex items-center gap-0.5 text-muted-foreground transition-colors hover:text-foreground"
									href={link.href}
								>
									{link.label}
									<ArrowUpRight aria-hidden className="size-3.5" />
								</a>
							</li>
						))}
					</ul>
				</div>
			</SlideFrame>
		</div>
	);
}
