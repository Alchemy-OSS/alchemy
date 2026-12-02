import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";

import { cn } from "@/lib/cn";

/** The Alchemy mark: a slime in the shape of an A. Same mark as the main site. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn("size-5", className)}
      viewBox={BRAND_MARK_VIEWBOX}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d={BRAND_MARK_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex items-center gap-2 font-semibold text-[15px] tracking-[-0.02em]",
        className,
      )}
    >
      <LogoMark />
      <span>Alchemy</span>
    </span>
  );
}
