import { cn } from "@alchemy/ui/lib/utils";
import type { ReactNode } from "react";

/** The centred icon, title, text and actions of every panel state screen. */
export function ScreenFrame({
	icon,
	title,
	children,
	actions,
	tone = "default",
}: {
	icon: ReactNode;
	title: string;
	children: ReactNode;
	actions?: ReactNode;
	tone?: "default" | "danger" | "info";
}) {
	return (
		<section className="flex flex-col items-center gap-4 px-6 py-16 text-center">
			<div
				className={cn(
					"[&_svg]:size-5",
					tone === "danger" ? "text-destructive" : "text-muted-foreground"
				)}
			>
				{icon}
			</div>
			<div className="max-w-md space-y-1.5">
				<h2 className="font-semibold text-lg tracking-tight">{title}</h2>
				<div className="text-muted-foreground text-sm leading-relaxed">
					{children}
				</div>
			</div>
			{actions ? (
				<div className="flex flex-wrap items-center justify-center gap-2">
					{actions}
				</div>
			) : null}
		</section>
	);
}
