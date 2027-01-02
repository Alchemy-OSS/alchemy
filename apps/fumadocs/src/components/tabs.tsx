"use client";

import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import {
  Tabs as FumadocsTabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "fumadocs-ui/components/tabs";
import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  useContext,
  useRef,
  useState,
} from "react";

/*
 * The docs' `<Tabs items>` and `<Tab value>` in MDX: the Fumadocs tabs, which
 * on a phone slide with the finger like the tabs of the main site
 * (packages/ui/src/lib/tab-slide.ts). Fumadocs still opens every tab, so a
 * remembered choice (`groupId`), a link to a tab and the keyboard work as
 * before.
 */

/** The tab whose panel is on the page next to the open one while they move. */
const BesideContext = createContext<string | null>(null);

/** The same value as Fumadocs gives an item, for links and saved choices. */
const tabOf = (item: string) => item.toLowerCase().replace(/\s/, "-");

interface TabsProps extends ComponentProps<typeof FumadocsTabs> {
  items: string[];
}

export function Tabs({
  children,
  defaultIndex = 0,
  defaultValue,
  items,
  label,
  ...props
}: TabsProps) {
  const [tab, setTab] = useState<string>(
    defaultValue ?? tabOf(items[defaultIndex] ?? ""),
  );
  /** A tab that slides in is opened with a click that goes to Fumadocs. */
  const opening = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  const slide = useTabSlide({
    onTab: (next) => {
      opening.current = true;
      bar.current
        ?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next)}"]`)
        // Not click(): Chrome skips that while Enter clicks the same tab.
        ?.dispatchEvent(new Event("click", { bubbles: true }));
      opening.current = false;
    },
    tab,
  });
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    const picked = (event.target as Element).closest<HTMLElement>("[data-tab]");
    if (picked?.dataset.tab && !opening.current) {
      event.stopPropagation();
      slide.to(picked.dataset.tab);
    }
  };

  return (
    <FumadocsTabs {...props} {...{ onValueChange: setTab, value: tab }}>
      <TabsList className="relative" onClickCapture={onClickCapture} ref={bar}>
        {label ? (
          <span className="my-auto me-auto text-sm font-medium">{label}</span>
        ) : null}
        {items.map((item) => (
          <TabsTrigger
            className="max-md:transition-none in-data-sliding:data-[active]:border-transparent"
            data-tab={tabOf(item)}
            key={item}
            value={tabOf(item)}
          >
            {item}
          </TabsTrigger>
        ))}
        {/* The line under the active tab while it moves to another one. */}
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-0 hidden h-px bg-fd-primary in-data-sliding:block"
          data-slot="slide-mark"
          ref={slide.mark}
        />
      </TabsList>
      {/* Its spacing is in app/surfaces.css. */}
      <div
        className="scroll-mt-36 max-md:touch-pan-y max-md:touch-pinch-zoom"
        data-slot="slide-frame"
        ref={slide.frame}
      >
        <div>
          <BesideContext value={slide.beside}>{children}</BesideContext>
        </div>
      </div>
    </FumadocsTabs>
  );
}

interface TabProps extends Omit<ComponentProps<typeof TabsContent>, "value"> {
  value: string;
}

export function Tab({ value, ...props }: TabProps) {
  const tab = tabOf(value);
  const beside = useContext(BesideContext) === tab;
  return (
    <TabsContent
      data-pane={tab}
      value={tab}
      {...(beside ? { hidden: false, keepMounted: true } : null)}
      {...props}
    />
  );
}
