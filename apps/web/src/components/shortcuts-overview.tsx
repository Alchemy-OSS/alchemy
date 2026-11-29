"use client";

import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { isTypingTarget } from "@/lib/panel/sections";
import {
	isShortcutOverviewKey,
	type ShortcutGroup,
	shortcutStore,
} from "@/lib/shortcuts";

import { Keys } from "./keys";

/** Works on every signed-in page. */
const GLOBAL_SHORTCUTS: ShortcutGroup = {
	heading: "Everywhere",
	id: "global",
	items: [
		{ keys: ["Ctrl", "K"], label: "Jump to a section, server or action" },
		{ keys: ["?"], label: "Show these shortcuts" },
	],
	order: 0,
};

function useShortcuts() {
	return useSyncExternalStore(
		shortcutStore.subscribe,
		shortcutStore.getState,
		shortcutStore.getState
	);
}

/**
 * "?" lists the keyboard shortcuts of the page you are on. Pages register
 * their own group while they are mounted, so nothing is listed that would
 * not work right now.
 */
export function ShortcutsOverview() {
	const { groups, open } = useShortcuts();

	useEffect(() => shortcutStore.register(GLOBAL_SHORTCUTS), []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (
				!isShortcutOverviewKey(event) ||
				isTypingTarget(event.target as Element | null)
			) {
				return;
			}
			event.preventDefault();
			shortcutStore.toggle();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const onOpenChange = useCallback(
		(next: boolean) => shortcutStore.setOpen(next),
		[]
	);

	if (!open) {
		return null;
	}
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Keyboard shortcuts</DialogTitle>
					<DialogDescription>
						What works on this page. Shortcuts pause while you type in a field.
					</DialogDescription>
				</DialogHeader>
				<div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
					{groups.map((group) => (
						<section aria-label={group.heading} key={group.id}>
							<h3 className="pb-1 text-[13px] text-muted-foreground">
								{group.heading}
							</h3>
							<ul className="divide-y border-y">
								{group.items.map((item) => (
									<li
										className="flex min-h-9 items-center justify-between gap-4 py-1.5 text-sm"
										key={`${item.label}-${item.keys.join("+")}`}
									>
										<span className="min-w-0">{item.label}</span>
										<Keys className="shrink-0" keys={item.keys} />
									</li>
								))}
							</ul>
						</section>
					))}
				</div>
			</DialogContent>
		</Dialog>
	);
}
