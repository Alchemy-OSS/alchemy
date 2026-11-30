import { cn } from "@alchemy/ui/lib/utils";
import type { ReactNode } from "react";

import { AuthSlime } from "./auth-slime";

/** Text link inside an auth page (footer, "Forgot password?"). */
export const AUTH_LINK =
	"rounded-sm text-foreground underline decoration-border underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The frame of the sign-in, create-account, password reset and two-factor
 * pages: one narrow column in the middle of the page, with the slime on top.
 */
export function AuthShell({
	title,
	description,
	children,
	footer,
	bubbles,
	happy,
	pending = false,
	steps,
}: {
	title: string;
	description?: ReactNode;
	children: ReactNode;
	footer?: ReactNode;
	/** Bubbles the slime has blown, of `steps` (create account). */
	bubbles?: number;
	/** The slime smiles (a step went well). */
	happy?: boolean;
	/**
	 * The session is still being checked: the page keeps its place with the
	 * slime asleep, and the form cannot be used or read yet.
	 */
	pending?: boolean;
	steps?: number;
}) {
	return (
		<div
			className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:pb-[max(3.5rem,10svh)]"
			data-auth-shell=""
		>
			<div className="w-full max-w-[22.5rem]">
				<AuthSlime
					bubbles={bubbles}
					className={cn(
						"[--slime-size:92px] sm:[--slime-size:112px]",
						steps ? "mt-9" : null
					)}
					happy={happy}
					resting={pending}
					steps={steps}
				/>
				<div
					aria-busy={pending || undefined}
					className={cn(
						"transition-opacity duration-300",
						pending ? "opacity-0" : "opacity-100"
					)}
					inert={pending}
				>
					<h1 className="mt-7 text-center font-medium text-[1.75rem] leading-[1.15] tracking-[-0.04em]">
						{title}
					</h1>
					{description ? (
						<p className="mt-2.5 text-balance text-center text-[15px] text-muted-foreground leading-snug tracking-[-0.01em]">
							{description}
						</p>
					) : null}
					<div className="mt-8">{children}</div>
					{footer ? (
						<div className="mt-7 text-center text-muted-foreground text-sm">
							{footer}
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}
