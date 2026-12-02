"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { type CSSProperties, useCallback, useState } from "react";

import { AuthSlime } from "@/components/auth/auth-slime";

const STATES = [
	["awake", "Awake"],
	["asleep", "Asleep"],
] as const;

type SlimeState = (typeof STATES)[number][0];

/** The slime's eyes take the colour behind it: here the tile, not the page. */
const ON_TILE = { "--background": "var(--card)" } as CSSProperties;

/**
 * The mark, alive, at the top of the brand page: the slime of the sign-in
 * pages on a tile of its own. Awake, it follows the pointer and nods off when
 * the page is left alone; the switch puts it to sleep and wakes it again.
 */
export function BrandSlime({ className }: { className?: string }) {
	const [state, setState] = useState<SlimeState>("awake");
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setState(event.target.value as SlimeState),
		[]
	);
	return (
		<div
			className={cn(
				"relative flex min-h-[340px] flex-col rounded-2xl bg-card p-4 sm:min-h-[440px] sm:p-6",
				className
			)}
		>
			<div
				className="flex flex-1 items-center justify-center py-10 [--slime-size:150px] sm:[--slime-size:208px]"
				style={ON_TILE}
			>
				<AuthSlime resting={state === "asleep"} />
			</div>
			<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
				<fieldset className="inline-flex rounded-full bg-background p-1">
					<legend className="sr-only">State of the mark</legend>
					{STATES.map(([value, label]) => (
						<label
							className={cn(
								"cursor-pointer rounded-full px-4 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
								state === value
									? "bg-foreground text-background"
									: "text-muted-foreground hover:text-foreground"
							)}
							key={value}
						>
							<input
								checked={state === value}
								className="sr-only"
								name="brand-slime-state"
								onChange={onChange}
								type="radio"
								value={value}
							/>
							{label}
						</label>
					))}
				</fieldset>
				<p className="max-w-[34ch] text-muted-foreground text-sm sm:text-right">
					{state === "awake"
						? "It follows your pointer, and nods off when nobody is around."
						: "Asleep, like a server when nobody is playing."}
				</p>
			</div>
		</div>
	);
}
