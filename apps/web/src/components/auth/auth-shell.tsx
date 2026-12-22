import { cn } from "@alchemy/ui/lib/utils";
import type { ReactNode } from "react";

import { AuthSlime } from "./auth-slime";

/** Text link inside an auth page (footer, "Forgot password?"). */
export const AUTH_LINK =
	"rounded-sm text-foreground underline decoration-border underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** Muted link in the footer of an auth page ("Forgot your password?"). */
export const AUTH_QUIET_LINK =
	"rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Full-width buttons of the auth pages: the same 56px height as the fields
 * (AuthField), fully round, as on ryuhq.com.
 */
export const AUTH_BUTTON = "h-14 w-full rounded-full text-[15px]";

/**
 * The frame of the sign-in, create-account, password reset and two-factor
 * pages, laid out like ryuhq.com's: one column in the middle of the page,
 * the heading on the left with the slime above it, large fields with no
 * labels, and the links centred under the form.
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
	textFirst = false,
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
	/**
	 * Shows the heading and the footer links while `pending`, so only the
	 * form waits for the session (#56).
	 */
	textFirst?: boolean;
}) {
	const wait = cn(
		"transition-opacity duration-300",
		pending ? "opacity-0" : "opacity-100"
	);
	return (
		<div
			className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:pb-[max(3.5rem,10svh)]"
			data-auth-shell=""
		>
			<div className="w-full max-w-md">
				<AuthSlime
					bubbles={bubbles}
					className={cn("[--slime-size:56px]", steps ? "mt-8" : null)}
					happy={happy}
					resting={pending}
					steps={steps}
				/>
				<div
					aria-busy={pending || undefined}
					className={textFirst ? undefined : wait}
					inert={pending && !textFirst}
				>
					<h1 className="mt-6 font-medium text-xl tracking-[-0.02em]">
						{title}
					</h1>
					{description ? (
						<p className="mt-1 text-pretty text-muted-foreground text-xl leading-snug tracking-[-0.02em]">
							{description}
						</p>
					) : null}
					<div
						className={cn("mt-6", textFirst ? wait : null)}
						inert={pending && textFirst}
					>
						{children}
					</div>
					{footer ? (
						<div className="mt-7 space-y-2.5 text-center text-muted-foreground text-sm">
							{footer}
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}
