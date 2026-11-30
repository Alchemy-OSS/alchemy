"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useEffect, useState } from "react";

const APPLE_DEVICE = /mac|iphone|ipad/i;

/** "Ctrl" or the Mac command sign, known only after mount. */
export function useModifierLabel(): string {
	const [label, setLabel] = useState("Ctrl");
	useEffect(() => {
		if (APPLE_DEVICE.test(window.navigator.userAgent)) {
			setLabel("⌘");
		}
	}, []);
	return label;
}

const KEY_CAP =
	"inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-foreground/[0.07] px-1 font-medium text-[11px] text-muted-foreground leading-none";

/**
 * Keys of a shortcut as small caps, in the UI font. "Ctrl" stands for the
 * platform's command key and shows as the command sign on a Mac.
 */
export function Keys({
	keys,
	className,
}: {
	keys: readonly string[];
	className?: string;
}) {
	const modifier = useModifierLabel();
	const labels = keys.map((key) => (key === "Ctrl" ? modifier : key));
	return (
		<kbd
			className={cn("inline-flex items-center gap-1 font-sans", className)}
			data-slot="command-shortcut"
		>
			{labels.map((label) => (
				<span className={KEY_CAP} key={label}>
					{label}
				</span>
			))}
		</kbd>
	);
}
