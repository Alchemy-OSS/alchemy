"use client";

import { createTabSlide } from "@alchemy/ui/lib/tab-slide";
import { onPhone } from "@alchemy/ui/lib/touch";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

interface TabSlideOptions<T extends string> {
	/** A finger landed: load what the tabs next to the open one need. */
	onLand?: ((neighbours: T[]) => void) | undefined;
	/** Must set `tab` at once. */
	onTab: (tab: T) => void;
	/** Where the tabs slide; on a phone when left out. */
	phone?: () => boolean;
	tab: T;
}

/** The tabs of a bar in their order, without the ones that are turned off. */
function tabsIn(mark: HTMLElement | null): string[] {
	const tabs =
		mark?.parentElement?.querySelectorAll<HTMLElement>(
			"[data-tab]:not([disabled], [aria-disabled=true])"
		) ?? [];
	return [...tabs].map((tab) => tab.dataset.tab ?? "");
}

/**
 * Tabs that slide on a phone. lib/tab-slide.ts says what markup they need and
 * components/tab-slide.tsx has it ready:
 *
 *   const slide = useTabSlide({ onTab, tab });
 *   bar:   <SlideChip active={...} onSelect={slide.to} tab={t} /> ...
 *          <SlideMark ref={slide.mark} />
 *   frame: <SlideFrame ref={slide.frame}>
 *            {tabs.filter(slide.shows).map((t) => <div data-pane={t} />)}
 *          </SlideFrame>
 */
export function useTabSlide<T extends string>(options: TabSlideOptions<T>) {
	const { tab } = options;
	const [beside, setBeside] = useState<string | null>(null);
	const mark = useRef<HTMLSpanElement | null>(null);
	const now = useRef(options);
	useLayoutEffect(() => {
		now.current = options;
	});
	const [slide] = useState(() =>
		createTabSlide({
			beside: (next) => flushSync(() => setBeside(next)),
			enabled: () => (now.current.phone ?? onPhone)(),
			mark: () => mark.current,
			open: (next, old) =>
				flushSync(() => {
					setBeside(old);
					now.current.onTab(next as T);
				}),
			tab: () => now.current.tab,
			tabs: () => tabsIn(mark.current),
		})
	);
	const frame = useCallback(
		(el: HTMLElement | null) => {
			if (!el) {
				return;
			}
			const detach = slide.attach(el);
			const land = () => {
				const { onLand, phone = onPhone, tab: open } = now.current;
				if (onLand && phone()) {
					const tabs = tabsIn(mark.current);
					const at = tabs.indexOf(open);
					onLand(tabs.filter((_, i) => Math.abs(i - at) === 1) as T[]);
				}
			};
			el.addEventListener("touchstart", land, { passive: true });
			return () => {
				el.removeEventListener("touchstart", land);
				detach();
				setBeside(null);
			};
		},
		[slide]
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new tab is the reason to look
	useLayoutEffect(() => slide.show(), [slide, tab]);

	return {
		/** The pane that is on the page next to the open one while they move. */
		beside,
		frame,
		mark,
		/** Whether the pane of a tab is on the page now. */
		shows: (each: string) => each === tab || each === beside,
		to: slide.to as (tab: T) => void,
	};
}

export type TabSlide<T extends string> = ReturnType<typeof useTabSlide<T>>;
