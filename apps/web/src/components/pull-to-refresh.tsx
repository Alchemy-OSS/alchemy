"use client";

import { useIsMobile } from "@alchemy/ui/hooks/use-mobile";
import { cn } from "@alchemy/ui/lib/utils";
import { RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

/** How far the mark comes down before letting go loads the page's list. */
const ENOUGH = 70;
/** The finger travels further than the mark, which feels like a weight. */
const WEIGHT = 0.5;
const BUZZ_MS = 8;

/** At the very top, with nothing open over the page. */
function canPull(from: Element): boolean {
	if (
		window.scrollY > 0 ||
		document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")
	) {
		return false;
	}
	for (let node: Element | null = from; node; node = node.parentElement) {
		if (node !== document.documentElement && node.scrollTop > 0) {
			return false;
		}
	}
	return true;
}

/**
 * Pulling the page down from its top on a phone does what the page's Refresh
 * button does. Render it once on a page that has that button.
 */
export function PullToRefresh({ onRefresh }: { onRefresh: () => unknown }) {
	const phone = useIsMobile();
	const [pull, setPull] = useState(0);
	const [busy, setBusy] = useState(false);
	const run = useEffectEvent(async () => {
		setBusy(true);
		try {
			await onRefresh();
		} finally {
			setBusy(false);
		}
	});

	useEffect(() => {
		if (!phone) {
			return;
		}
		// The browser's own pull would load the whole page again.
		const root = document.documentElement;
		root.style.overscrollBehaviorY = "contain";
		const stop = new AbortController();
		const listen = { passive: true, signal: stop.signal };
		let from: { x: number; y: number } | null = null;
		let far = 0;
		const drop = () => {
			from = null;
			far = 0;
			setPull(0);
		};
		window.addEventListener(
			"touchstart",
			(event) => {
				const [touch] = event.touches;
				far = 0;
				from =
					event.touches.length === 1 && canPull(event.target as Element)
						? { x: touch.clientX, y: touch.clientY }
						: null;
			},
			listen
		);
		window.addEventListener(
			"touchmove",
			(event) => {
				if (!from) {
					return;
				}
				const [touch] = event.touches;
				const dy = touch.clientY - from.y;
				// A scroll or a swipe to the side is something else.
				if (far === 0 && Math.abs(touch.clientX - from.x) >= dy) {
					from = null;
					return;
				}
				const next = Math.max(0, Math.min(1, (dy * WEIGHT) / ENOUGH));
				if (next === 1 && far < 1) {
					navigator.vibrate?.(BUZZ_MS);
				}
				far = next;
				setPull(next);
			},
			listen
		);
		window.addEventListener(
			"touchend",
			() => {
				const enough = far === 1;
				drop();
				if (enough) {
					run();
				}
			},
			listen
		);
		window.addEventListener("touchcancel", drop, listen);
		return () => {
			stop.abort();
			root.style.removeProperty("overscroll-behavior-y");
		};
	}, [phone]);

	const shown = busy ? 1 : pull;
	if (!phone || shown === 0) {
		return null;
	}
	return (
		<div
			className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-40 flex justify-center"
			data-slot="pull-to-refresh"
			role="status"
			style={{
				opacity: shown,
				transform: `translateY(${shown * ENOUGH - ENOUGH / 4}px)`,
			}}
		>
			<span className="flex size-9 items-center justify-center rounded-full bg-popover text-popover-foreground shadow-lg">
				<RefreshCw
					aria-hidden
					className={cn(
						"size-4",
						busy && "animate-spin motion-reduce:animate-none"
					)}
					style={busy ? undefined : { rotate: `${shown * 270}deg` }}
				/>
				<span className="sr-only">{busy ? "Loading again" : ""}</span>
			</span>
		</div>
	);
}
