"use client";

import {
	PILL,
	PILL_BAR,
	PILL_MARK,
	PILL_OFF,
	PILL_ON,
	SlideFrame,
	SlideMark,
} from "@alchemy/ui/components/tab-slide";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import {
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import {
	type MediaItem,
	MediaThumb,
	MediaViewer,
} from "@/components/media-viewer";

import { SCREENS } from "./panel-screens-data";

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

/** The screens as pictures for the viewer, desktop takes or phone takes. */
function screenItems(phone: boolean): MediaItem[] {
	const size = phone ? PHONE : DESKTOP;
	const suffix = phone ? "-phone" : "";
	return SCREENS.map((screen) => ({
		alt: screen.alt,
		caption: screen.note,
		darkSrc: `/screens/${screen.id}${suffix}-dark.webp`,
		height: size.height,
		id: `${screen.id}${suffix}`,
		src: `/screens/${screen.id}${suffix}-light.webp`,
		width: size.width,
	}));
}

const SCREEN_IDS: readonly string[] = SCREENS.map((screen) => screen.id);

const DESKTOP_ITEMS = screenItems(false);
const PHONE_ITEMS = screenItems(true);

const DESKTOP_SIZES =
	"(min-width: 1760px) 1290px, (min-width: 1024px) 75vw, 100vw";

/** From `sm` up the frame shows the desktop takes (as its classes do). */
const WIDE_QUERY = "(min-width: 40rem)";

function subscribeWide(onChange: () => void) {
	const query = window.matchMedia(WIDE_QUERY);
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}

function useWide() {
	return useSyncExternalStore(
		subscribeWide,
		() => window.matchMedia(WIDE_QUERY).matches,
		() => true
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
	// The screens beside the open one load when a finger lands on it.
	const onLand = useCallback((neighbours: string[]) => {
		const near = neighbours.map((id) => SCREEN_IDS.indexOf(id));
		setSeen((prev) => [...new Set([...prev, ...near])]);
	}, []);
	const slide = useTabSlide<string>({
		onLand,
		onTab: (id) => pick(SCREEN_IDS.indexOf(id)),
		tab: SCREEN_IDS[active] ?? "",
	});
	const { beside, to } = slide;
	// Once a finger moves the screens they no longer step by themselves.
	useEffect(() => {
		if (beside) {
			setAuto(false);
		}
	}, [beside]);

	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			const step = KEY_STEPS[event.key] ?? 0;
			if (step === 0) {
				return;
			}
			event.preventDefault();
			const next = (active + step + SCREENS.length) % SCREENS.length;
			to(SCREEN_IDS[next] ?? "");
			tablist.current
				?.querySelector<HTMLButtonElement>(`[data-tab="${SCREEN_IDS[next]}"]`)
				?.focus();
		},
		[active, to]
	);

	const onTabClick = useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			// Also a click on the open screen says: stay here.
			setAuto(false);
			to(event.currentTarget.dataset.tab ?? "");
		},
		[to]
	);

	// Opening a screen stops the stepping; moving through the screens in the
	// viewer moves the frame along, so closing lands on the screen shown.
	const onViewerOpen = useCallback((open: boolean) => {
		if (open) {
			setAuto(false);
		}
	}, []);

	const wide = useWide();

	return (
		<MediaViewer
			items={wide ? DESKTOP_ITEMS : PHONE_ITEMS}
			onIndexChange={pick}
			onOpenChange={onViewerOpen}
		>
			<div className="grid gap-x-6 gap-y-4 lg:grid-cols-12 lg:items-end">
				<div
					aria-label="Panel screens"
					className={cn(
						PILL_BAR,
						"-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 lg:order-2 lg:col-span-3 lg:flex-col lg:gap-0 lg:overflow-visible lg:pb-2"
					)}
					onKeyDown={onKeyDown}
					ref={tablist}
					role="tablist"
				>
					{SCREENS.map((screen, index) => (
						<button
							aria-controls={`panel-screen-${screen.id}`}
							aria-selected={index === active}
							className={cn(
								// Phones and tablets: a row of pills.
								PILL,
								"shrink-0",
								// Desktop: a list, one screen per row, with what it is for.
								"lg:h-auto lg:rounded-xl lg:px-4 lg:py-4 lg:text-left",
								index === active
									? [PILL_ON, "lg:bg-card lg:text-foreground"]
									: [PILL_OFF, "lg:hover:bg-card/60"]
							)}
							data-tab={screen.id}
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
					<SlideMark className={PILL_MARK} ref={slide.mark} />
				</div>
				<div className="min-w-0 lg:order-1 lg:col-span-9" ref={frame}>
					<SlideFrame
						ref={slide.frame}
						track="grid grid-cols-1 md:relative md:aspect-[1280/800] md:overflow-hidden md:rounded-xl md:bg-card"
					>
						{SCREENS.map((screen, index) =>
							// The next screen is loaded ahead, so it can fade in at once.
							seen.includes(index) ||
							index === (active + 1) % SCREENS.length ||
							slide.shows(screen.id) ? (
								<div
									aria-labelledby={`panel-tab-${screen.id}`}
									className={cn(
										"transition-opacity duration-500 [grid-area:1/1] motion-reduce:transition-none md:absolute md:inset-0",
										// On a phone they slide from the first pick on, and never fade.
										!auto || beside ? "max-md:transition-none" : null,
										slide.shows(screen.id)
											? "opacity-100"
											: "pointer-events-none opacity-0"
									)}
									data-pane={screen.id}
									id={`panel-screen-${screen.id}`}
									inert={index !== active}
									key={screen.id}
									role="tabpanel"
								>
									<div className="max-md:mx-auto max-sm:aspect-[390/780] max-sm:max-w-[390px] sm:max-md:aspect-[1280/800] max-md:overflow-hidden max-md:rounded-xl max-md:bg-card">
										<div className="sm:hidden">
											<MediaThumb
												className="rounded-xl"
												item={PHONE_ITEMS[index] as MediaItem}
												sizes="100vw"
											/>
										</div>
										<div className="hidden sm:block">
											<MediaThumb
												className="rounded-xl"
												item={DESKTOP_ITEMS[index] as MediaItem}
												sizes={DESKTOP_SIZES}
											/>
										</div>
									</div>
								</div>
							) : null
						)}
					</SlideFrame>
				</div>
			</div>
		</MediaViewer>
	);
}
