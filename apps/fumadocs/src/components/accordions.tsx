import { Children, isValidElement, type ReactNode } from "react";

import { BouncyAccordion } from "@/components/motion/bouncy-accordion";

/*
 * The docs' `<Accordions>` and `<Accordion title>` in MDX, drawn with the
 * main site's bouncy accordion instead of the Fumadocs one. The MDX keeps
 * its syntax: `<Accordions type="multiple">` lets several rows stay open.
 */

interface AccordionProps {
  children?: ReactNode;
  /** Kept for MDX written for Fumadocs; the row id is its title. */
  id?: string;
  title: string;
}

/** Answer text: the page's prose, not the small muted FAQ style. */
const CLASS_NAMES = {
  description:
    "text-[15px] text-foreground leading-7 [&>:first-child]:mt-0 [&>:last-child]:mb-0",
  root: "my-6",
  title: "whitespace-normal text-[15px]",
  trigger: "py-3",
};

export function Accordions({
  children,
  type = "single",
}: {
  children?: ReactNode;
  type?: "single" | "multiple";
}) {
  const items = Children.toArray(children).flatMap((child) => {
    if (!isValidElement<AccordionProps>(child) || !child.props.title) {
      return [];
    }
    return [
      {
        description: child.props.children,
        id: child.props.id ?? child.props.title,
        title: child.props.title,
      },
    ];
  });
  return (
    <BouncyAccordion
      classNames={CLASS_NAMES}
      items={items}
      multiple={type === "multiple"}
    />
  );
}

/** One row on its own; inside `<Accordions>` only its props are read. */
export function Accordion({ children, id, title }: AccordionProps) {
  return (
    <BouncyAccordion
      classNames={CLASS_NAMES}
      items={[{ description: children, id: id ?? title, title }]}
    />
  );
}
