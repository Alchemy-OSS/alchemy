"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useSyncExternalStore } from "react";

import {
	detectPlatform,
	type Platform,
	shortcutKeys,
	shortcutText,
} from "./shortcut";

function subscribeNothing() {
	return () => undefined;
}

function clientPlatform(): Platform {
	return detectPlatform(
		typeof navigator === "undefined" ? undefined : navigator
	);
}

function serverPlatform(): Platform {
	return "other";
}

/** "mac" on Apple devices (shows Cmd), "other" elsewhere and during server render. */
export function usePlatform(): Platform {
	return useSyncExternalStore(subscribeNothing, clientPlatform, serverPlatform);
}

const KEY_CAP =
	"inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1 font-medium font-sans text-[11px] text-muted-foreground leading-none";

/** A key cap, e.g. Esc or Enter. */
export function Key({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return <kbd className={cn(KEY_CAP, className)}>{children}</kbd>;
}

/** Ctrl K or Cmd K as key caps, read out as words. */
export function ShortcutHint({ className }: { className?: string }) {
	const platform = usePlatform();
	return (
		<span className={cn("inline-flex items-center gap-0.5", className)}>
			<span aria-hidden className="inline-flex items-center gap-0.5">
				{shortcutKeys(platform).map((key) => (
					<Key key={key}>{key}</Key>
				))}
			</span>
			<span className="sr-only">{shortcutText(platform)}</span>
		</span>
	);
}
