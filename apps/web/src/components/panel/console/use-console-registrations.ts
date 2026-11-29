"use client";

import { useEffect, useMemo } from "react";

import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { type ShortcutGroup, shortcutStore } from "@/lib/shortcuts";

const APPLE_DEVICE = /mac|iphone|ipad/i;

/**
 * The console's shortcuts for the "?" overview. Ctrl+R is the Control key on
 * a Mac too (Cmd+R reloads the page), so it is not written as "Ctrl", which
 * the overview shows as the command sign there.
 */
function consoleShortcuts(apple: boolean): ShortcutGroup {
	return {
		heading: "Console",
		id: "console",
		items: [
			{ keys: ["/"], label: "Go to the command box" },
			{ keys: ["Tab"], label: "Complete the command" },
			{ keys: ["↑"], label: "Previous command" },
			{ keys: ["↓"], label: "Next command" },
			{
				keys: [apple ? "⌃" : "Ctrl", "R"],
				label: "Search the command history",
			},
			{ keys: ["Ctrl", "F"], label: "Search the log" },
			{ keys: ["Esc"], label: "Close the list, then clear the box" },
		],
		order: 100,
	};
}

export interface ConsoleActions {
	clear: () => void;
	copy: () => void;
	download: () => void;
	jumpToLatest: () => void;
	largerText: () => void;
	paused: boolean;
	search: () => void;
	smallerText: () => void;
	timestamps: boolean;
	togglePaused: () => void;
	toggleTimestamps: () => void;
	toggleWrap: () => void;
	wrap: boolean;
}

/**
 * Lists the console's shortcuts in the "?" overview and its actions in the
 * Ctrl K palette while the console is open.
 */
export function useConsoleRegistrations(actions: ConsoleActions) {
	useEffect(
		() =>
			shortcutStore.register(
				consoleShortcuts(APPLE_DEVICE.test(window.navigator.userAgent))
			),
		[]
	);
	const {
		clear,
		copy,
		download,
		jumpToLatest,
		largerText,
		paused,
		search,
		smallerText,
		timestamps,
		togglePaused,
		toggleTimestamps,
		toggleWrap,
		wrap,
	} = actions;
	const commands = useMemo<PaletteCommand[]>(
		() => [
			{
				id: "console-search",
				keywords: "find log",
				label: "Search the console log",
				run: search,
				shortcut: ["Ctrl", "F"],
			},
			{
				id: "console-pause",
				keywords: "hold freeze log",
				label: paused ? "Resume the console log" : "Pause the console log",
				run: togglePaused,
			},
			{
				id: "console-latest",
				keywords: "bottom newest end",
				label: "Jump to the latest console line",
				run: jumpToLatest,
			},
			{
				id: "console-download",
				keywords: "save export",
				label: "Download the console log",
				run: download,
			},
			{ id: "console-copy", label: "Copy the console log", run: copy },
			{
				id: "console-clear",
				keywords: "empty",
				label: "Clear the console",
				run: clear,
			},
			{
				id: "console-timestamps",
				keywords: "time",
				label: timestamps
					? "Hide console timestamps"
					: "Show console timestamps",
				run: toggleTimestamps,
			},
			{
				id: "console-wrap",
				keywords: "long lines",
				label: wrap
					? "Stop wrapping long console lines"
					: "Wrap long console lines",
				run: toggleWrap,
			},
			{
				id: "console-larger",
				keywords: "font size zoom bigger",
				label: "Larger console text",
				run: largerText,
			},
			{
				id: "console-smaller",
				keywords: "font size zoom",
				label: "Smaller console text",
				run: smallerText,
			},
		],
		[
			clear,
			copy,
			download,
			jumpToLatest,
			largerText,
			paused,
			search,
			smallerText,
			timestamps,
			togglePaused,
			toggleTimestamps,
			toggleWrap,
			wrap,
		]
	);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Console",
				id: "console",
				order: 20,
			}),
		[commands]
	);
}
