"use client";

import { cn } from "@alchemy/ui/lib/utils";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Screens of the real panel, taken from a running server and stored in
 * `public/screens` (see `public/screens/README.md` for how to retake them).
 * Each has a desktop and a phone take, in light and dark.
 */
const SCREENS = [
	{
		alt: "The Servers page: three servers in a list, each with its address, status, players online and memory, and buttons to restart, stop or wake it.",
		id: "dashboard",
		label: "Servers",
		note: "Every server you own, with its address and who is on it.",
	},
	{
		alt: "The Overview tab of a Minecraft server: live CPU, memory, disk and players, the latest console lines, who is online, the last backup and the next scheduled task.",
		id: "overview",
		label: "Overview",
		note: "How the server is doing right now, on one page.",
	},
	{
		alt: "The Console tab: the live server log with search, filters and a command line under it.",
		id: "console",
		label: "Console",
		note: "The live log, and a line to type commands into.",
	},
	{
		alt: "The Files tab: the server's folders and files with size and date, a search box, and buttons to upload and create.",
		id: "files",
		label: "Files",
		note: "Upload, edit and search the server's files in the browser.",
	},
	{
		alt: "The Backups tab: two backups with their size and age, a Restore button on each, and a Create backup button.",
		id: "backups",
		label: "Backups",
		note: "Save the world before anything risky. Restore in one click.",
	},
] as const;

/** Pixel sizes of the takes: 1280 × 800 and 390 × 780, both at 2x. */
const DESKTOP = { height: 1600, width: 2560 } as const;
const PHONE = { height: 1560, width: 780 } as const;

/** How long a screen stays before the next one, until the visitor picks one. */
const DWELL_MS = 5200;

/** Arrow keys that move between the screens, and by how much. */
const KEY_STEPS: Record<string, number> = {
	ArrowDown: 1,
	ArrowLeft: -1,
	ArrowRight: 1,
	ArrowUp: -1,
};

function Take({
	alt,
	file,
	phone,
}: {
	alt: string;
	file: string;
	phone: boolean;
}) {
	const size = phone ? PHONE : DESKTOP;
	const sizes = phone
		? "100vw"
		: "(min-width: 1760px) 1290px, (min-width: 1024px) 75vw, 100vw";
	return (
		<>
			<Image
				alt={alt}
				className="block h-auto w-full dark:hidden"
				height={size.height}
				loading="lazy"
				sizes={sizes}
				src={`/screens/${file}-light.webp`}
				width={size.width}
			/>
			<Image
				alt={alt}
				className="hidden h-auto w-full dark:block"
				height={size.height}
				loading="lazy"
				sizes={sizes}
				src={`/screens/${file}-dark.webp`}
				width={size.width}
			/>
		</>
	);
}

/**
 * The real panel on the home page, one screen at a time: the picture on the
 * left, the list of screens beside it (a row of pills over it on phones).
 * It steps through the screens by itself while it is on screen, and stays on
 * the one the visitor picks.
 */
export function PanelScreens() {
	const [active, setActive] = useState(0);
	const [seen, setSeen] = useState<readonly number[]>([0]);
	const [auto, setAuto] = useState(true);
	const frame = useRef<HTMLDivElement>(null);
	const tablist = useRef<HTMLDivElement>(null);

	const show = useCallback((index: number) => {
		setActive(index);
		setSeen((prev) => (prev.includes(index) ? prev : [...prev, index]));
	}, []);

	// Step through the screens while the frame is visible.
	useEffect(() => {
		const el = frame.current;
		if (!(auto && el)) {
			return;
		}
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			return;
		}
		let timer: number | undefined;
		const observer = new IntersectionObserver(
			([entry]) => {
				window.clearInterval(timer);
				if (entry?.isIntersecting) {
					timer = window.setInterval(() => {
						setActive((prev) => {
							const next = (prev + 1) % SCREENS.length;
							setSeen((list) => (list.includes(next) ? list : [...list, next]));
							return next;
						});
					}, DWELL_MS);
				}
			},
			{ threshold: 0.5 }
		);
		observer.observe(el);
		return () => {
			observer.disconnect();
			window.clearInterval(timer);
		};
	}, [auto]);

	const pick = useCallback(
		(index: number) => {
			setAuto(false);
			show(index);
		},
		[show]
	);

	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			const step = KEY_STEPS[event.key] ?? 0;
			if (step === 0) {
				return;
			}
			event.preventDefault();
			const next = (active + step + SCREENS.length) % SCREENS.length;
			pick(next);
			tablist.current
				?.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)
				?.focus();
		},
		[active, pick]
	);

	const onTabClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			pick(Number(event.currentTarget.dataset.index));
		},
		[pick]
	);

	return (
		<div className="grid gap-x-6 gap-y-4 lg:grid-cols-12 lg:items-end">
			<div
				aria-label="Panel screens"
				className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 lg:order-2 lg:col-span-3 lg:flex-col lg:gap-0 lg:overflow-visible lg:pb-2"
				onKeyDown={onKeyDown}
				ref={tablist}
				role="tablist"
			>
				{SCREENS.map((screen, index) => (
					<button
						aria-controls={`panel-screen-${screen.id}`}
						aria-selected={index === active}
						className={cn(
							"shrink-0 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
							// Phones and tablets: a row of pills.
							"h-9 rounded-full px-3.5 text-sm",
							// Desktop: a list, one screen per row, with what it is for.
							"lg:h-auto lg:rounded-none lg:border-t lg:px-0 lg:py-4 lg:text-left lg:last:border-b",
							index === active
								? "bg-foreground text-background lg:bg-transparent lg:text-foreground"
								: "text-muted-foreground hover:bg-subtle hover:text-foreground lg:hover:bg-transparent"
						)}
						data-index={index}
						id={`panel-tab-${screen.id}`}
						key={screen.id}
						onClick={onTabClick}
						role="tab"
						tabIndex={index === active ? 0 : -1}
						type="button"
					>
						<span className="lg:flex lg:items-center lg:gap-2.5 lg:font-medium lg:text-xl lg:tracking-[-0.03em]">
							<span
								aria-hidden
								className={cn(
									"hidden size-1.5 rounded-full bg-foreground transition-opacity lg:block",
									index === active ? "opacity-100" : "opacity-0"
								)}
							/>
							{screen.label}
						</span>
						<span
							className={cn(
								"mt-1 hidden max-w-xs pl-4 font-normal text-sm lg:block",
								index === active
									? "text-muted-foreground"
									: "text-muted-foreground/70"
							)}
						>
							{screen.note}
						</span>
					</button>
				))}
			</div>
			<div
				className="relative mx-auto aspect-[390/780] w-full max-w-[390px] overflow-hidden rounded-xl border bg-card sm:aspect-[1280/800] sm:max-w-none lg:order-1 lg:col-span-9"
				ref={frame}
			>
				{SCREENS.map((screen, index) =>
					// The next screen is loaded ahead, so it can fade in at once.
					seen.includes(index) || index === (active + 1) % SCREENS.length ? (
						<div
							aria-hidden={index !== active}
							aria-labelledby={`panel-tab-${screen.id}`}
							className={cn(
								"absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none",
								index === active ? "opacity-100" : "opacity-0"
							)}
							id={`panel-screen-${screen.id}`}
							key={screen.id}
							role="tabpanel"
						>
							<div className="sm:hidden">
								<Take alt={screen.alt} file={`${screen.id}-phone`} phone />
							</div>
							<div className="hidden sm:block">
								<Take alt={screen.alt} file={screen.id} phone={false} />
							</div>
						</div>
					) : null
				)}
			</div>
		</div>
	);
}
