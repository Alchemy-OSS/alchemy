import {
	BRAND_MARK_ASLEEP_PATH,
	BRAND_MARK_PATH,
	BRAND_MARK_VIEWBOX,
} from "@alchemy/shared/brand";
import { cn } from "@alchemy/ui/lib/utils";

/**
 * The Alchemy mark: a slime with a bubble above it. Monochrome, uses
 * currentColor. `asleep` closes its eyes, for a server that is asleep.
 */
export function LogoMark({
	asleep = false,
	className,
}: {
	asleep?: boolean;
	className?: string;
}) {
	return (
		<svg
			aria-hidden
			className={cn("size-5", className)}
			viewBox={BRAND_MARK_VIEWBOX}
			xmlns="http://www.w3.org/2000/svg"
		>
			<path
				d={asleep ? BRAND_MARK_ASLEEP_PATH : BRAND_MARK_PATH}
				fill="currentColor"
				fillRule="evenodd"
			/>
		</svg>
	);
}

export function Logo({ className }: { className?: string }) {
	return (
		<span
			className={cn(
				"flex items-center gap-2 font-semibold text-[15px] tracking-[-0.02em]",
				className
			)}
		>
			<LogoMark />
			<span>Alchemy</span>
		</span>
	);
}
