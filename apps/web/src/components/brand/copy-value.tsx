"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import type { BrandColor } from "@/lib/brand-kit";

const COPIED_MS = 1500;

/** Copies `value` on demand; `copied` stays true for a moment afterwards. */
function useCopy(value: string): { copied: boolean; copy: () => void } {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
		return () => window.clearTimeout(timer);
	}, [copied]);

	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(true);
		} catch {
			toast.error("Could not access the clipboard");
		}
	}, [value]);

	return { copied, copy };
}

/** A small button with a copy icon, which turns into a tick once it copied. */
export function CopyValue({
	className,
	label,
	value,
}: {
	className?: string;
	/** What is copied, for screen readers and the tooltip. */
	label: string;
	value: string;
}) {
	const { copied, copy } = useCopy(value);
	const Icon = copied ? Check : Copy;
	return (
		<button
			aria-label={copied ? "Copied" : label}
			className={cn("cursor-pointer", className)}
			onClick={copy}
			title={label}
			type="button"
		>
			<Icon aria-hidden />
		</button>
	);
}

/** Colours dark enough to carry white text. */
const DARK_SWATCHES = 3;

function Swatch({ color, dark }: { color: BrandColor; dark: boolean }) {
	const { copied, copy } = useCopy(color.hex);
	return (
		<li className="flex min-w-0 transition-[flex-grow] duration-300 ease-out sm:flex-1 sm:hover:grow-[1.5] sm:focus-within:grow-[1.5]">
			<button
				aria-label={copied ? "Copied" : `Copy ${color.hex}`}
				className={cn(
					"flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:flex-col sm:items-start",
					dark ? "text-white" : "text-black"
				)}
				onClick={copy}
				style={{ backgroundColor: color.hex }}
				type="button"
			>
				<span className="font-medium text-sm">{color.name}</span>
				<span className="text-right sm:text-left">
					<span className="block text-sm tabular-nums">
						{copied ? "Copied" : color.hex}
					</span>
					<span className="mt-0.5 hidden text-xs opacity-60 sm:block">
						{color.use}
					</span>
				</span>
			</button>
		</li>
	);
}

/** The palette as one strip, dark to light. A click copies the colour. */
export function BrandColors({ colors }: { colors: readonly BrandColor[] }) {
	return (
		<ul className="flex flex-col gap-1.5 rounded-2xl bg-card p-1.5 sm:h-56 sm:flex-row">
			{colors.map((color, index) => (
				<Swatch color={color} dark={index < DARK_SWATCHES} key={color.hex} />
			))}
		</ul>
	);
}
