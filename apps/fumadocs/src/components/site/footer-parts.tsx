"use client";

import { ArrowUp } from "lucide-react";
import type { ReactNode } from "react";

import { BouncyAccordion } from "@/components/motion/bouncy-accordion";
import { cn } from "@/lib/cn";

import { ICON_BUTTON } from "./site-header";

/*
 * The interactive parts of the footer, the same ones as the main site
 * (apps/web/src/components/footer-parts.tsx). Keep the two in step.
 */

export interface FooterNavColumn {
  id: string;
  /** `<li>` items with one link each. */
  links: ReactNode;
  title: string;
}

const FOOTER_LIST =
  "text-muted-foreground text-sm [&_a:hover]:text-foreground [&_a]:block [&_a]:transition-colors";

/**
 * The footer's link columns: side by side from md up, and on phones one
 * bouncy accordion so the footer is a few short rows instead of one long
 * list.
 */
export function FooterNav({
  columns,
  className,
}: {
  columns: FooterNavColumn[];
  /** Grid classes for the columns from md up. */
  className?: string;
}) {
  return (
    <>
      <div className="py-8 md:hidden">
        <BouncyAccordion
          classNames={{ title: "text-[15px]" }}
          items={columns.map((column) => ({
            description: (
              <ul className={cn(FOOTER_LIST, "[&_a]:py-2")}>{column.links}</ul>
            ),
            id: column.id,
            title: column.title,
          }))}
        />
      </div>
      <div className={cn("max-md:hidden", className)}>
        {columns.map((column) => (
          <div key={column.id}>
            <h3 className="mb-4 font-medium text-sm">{column.title}</h3>
            <ul className={cn(FOOTER_LIST, "[&_a]:py-1.5")}>{column.links}</ul>
          </div>
        ))}
      </div>
    </>
  );
}

function scrollToTop() {
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  window.scrollTo({ behavior: reduceMotion ? "auto" : "smooth", top: 0 });
}

/** Returns to the top of the page; sits beside the theme button. */
export function BackToTop() {
  return (
    <button
      className={ICON_BUTTON}
      onClick={scrollToTop}
      title="Back to top"
      type="button"
    >
      <ArrowUp aria-hidden="true" />
      <span className="sr-only">Back to top</span>
    </button>
  );
}
