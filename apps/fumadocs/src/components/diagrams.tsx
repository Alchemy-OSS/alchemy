import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import type { CSSProperties, ReactNode } from "react";

import { MERMAID, SKETCHES } from "@/diagrams/diagrams.generated";
import { chartKey, normalizeChart } from "@/diagrams/key";
import { cn } from "@/lib/cn";

/*
 * Pictures for the docs: Mermaid charts, Excalidraw sketches and screens of
 * the real panel. All three are drawn ahead of time, so a page ships no
 * diagram library and looks the same before and after JavaScript loads.
 */

/** A sketch is never shown smaller than this share of its drawn size. */
const SKETCH_MIN_SCALE = 0.6;

/** Third number of an SVG's `viewBox`: its width. */
const VIEW_BOX_WIDTH = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) [\d.]+"/;

/**
 * A production build never ships a diagram's source with a "run the script"
 * hint: it stops here instead. Development shows the hint.
 */
function notDrawn(what: string): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `${what} is not drawn: run \`bun scripts/render-diagrams.ts\` in apps/fumadocs and commit the result`,
    );
  }
}

function Caption({ children }: { children?: ReactNode }) {
  if (!children) {
    return null;
  }
  return (
    <figcaption className="mt-3 text-center text-fd-muted-foreground text-sm">
      {children}
    </figcaption>
  );
}

/**
 * A Mermaid chart, written in the page as Mermaid text:
 *
 *     <Mermaid alt="What it shows" chart={`
 *     flowchart LR
 *       A --> B
 *     `} />
 *
 * `bun scripts/render-diagrams.ts` draws every chart of the docs once and
 * stores the result; this component inlines it, in the colours of the theme.
 * A chart that has not been drawn yet shows its source in development and
 * fails the production build (src/diagrams/diagrams.test.ts fails too).
 */
export function Mermaid({
  chart,
  alt,
  caption,
  className,
}: {
  /** One sentence for people who cannot see the chart. */
  alt: string;
  caption?: ReactNode;
  chart: string;
  className?: string;
}) {
  const svg = MERMAID[chartKey(chart)];
  if (!svg) {
    notDrawn(`Mermaid chart "${alt}"`);
    return (
      <figure className="not-prose my-8">
        <pre className="overflow-x-auto rounded-xl bg-fd-card p-4 text-sm">
          {normalizeChart(chart)}
        </pre>
        <Caption>
          {caption ?? alt} (not drawn yet: run{" "}
          <code>bun scripts/render-diagrams.ts</code>)
        </Caption>
      </figure>
    );
  }
  // The width the chart was drawn at; global.css keeps it readable with it.
  const drawnWidth = VIEW_BOX_WIDTH.exec(svg)?.[1];
  return (
    <figure className={cn("not-prose my-8", className)}>
      <div
        aria-label={alt}
        className="diagram overflow-x-auto"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: our own drawing, written by scripts/render-diagrams.ts
        dangerouslySetInnerHTML={{ __html: svg }}
        role="img"
        style={
          drawnWidth
            ? ({ "--dg-w": `${drawnWidth}px` } as CSSProperties)
            : undefined
        }
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a chart that scrolls sideways must be reachable from the keyboard
        tabIndex={0}
      />
      <Caption>{caption}</Caption>
    </figure>
  );
}

/**
 * An Excalidraw sketch from `src/diagrams/excalidraw/<name>.excalidraw`,
 * exported to `public/diagrams/<name>.svg` by `scripts/render-diagrams.ts`.
 * Dark mode uses Excalidraw's own inversion (see global.css).
 */
export function Sketch({
  name,
  alt,
  caption,
  className,
}: {
  alt: string;
  caption?: ReactNode;
  className?: string;
  name: string;
}) {
  const size = SKETCHES[name];
  if (!size) {
    notDrawn(`Sketch "${name}"`);
    return (
      <figure className="not-prose my-8 rounded-xl bg-fd-card p-4 text-fd-muted-foreground text-sm">
        Sketch “{name}” is not exported yet: run{" "}
        <code>bun scripts/render-diagrams.ts</code>.
      </figure>
    );
  }
  return (
    <figure className={cn("not-prose my-8", className)}>
      {/* Like a chart, a sketch scrolls sideways before its text gets too small. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area must be reachable from the keyboard */}
      <div className="overflow-x-auto" tabIndex={0}>
        {/* biome-ignore lint/performance/noImgElement: an SVG with its own fonts; nothing for the image optimiser to do */}
        <img
          alt={alt}
          className="sketch mx-auto block h-auto w-full"
          height={size.height}
          loading="lazy"
          src={`/diagrams/${name}.svg`}
          style={{
            maxWidth: size.width,
            minWidth: Math.round(size.width * SKETCH_MIN_SCALE),
          }}
          width={size.width}
        />
      </div>
      <Caption>{caption}</Caption>
    </figure>
  );
}

/** Pixel sizes of the panel screens in `public/screens`, both taken at 2x. */
const SCREEN = { height: 1600, width: 2560 } as const;
const PHONE_SCREEN = { height: 1560, width: 780 } as const;

/*
 * A screen sits on a card-grey mat rather than in an outline, so a white
 * screen still has an edge on the white page. The screen's corners follow
 * the mat's, 6px in.
 */
const SCREEN_MAT =
  "rounded-xl bg-fd-card p-1.5 [&_img]:rounded-[calc(var(--radius)-2px)]";

function ScreenPair({
  alt,
  file,
  phone,
}: {
  alt: string;
  file: string;
  phone: boolean;
}) {
  const size = phone ? PHONE_SCREEN : SCREEN;
  const sizes = phone ? "390px" : "(min-width: 1280px) 840px, 100vw";
  return (
    <>
      <ImageZoom
        alt={alt}
        className="block h-auto w-full dark:hidden"
        height={size.height}
        sizes={sizes}
        src={`/screens/${file}-light.webp`}
        width={size.width}
      />
      <ImageZoom
        alt={alt}
        className="hidden h-auto w-full dark:block"
        height={size.height}
        sizes={sizes}
        src={`/screens/${file}-dark.webp`}
        width={size.width}
      />
    </>
  );
}

/**
 * A screen of the real panel, from `public/screens/<name>-light.webp` and
 * `-dark.webp` (see `public/screens/README.md` for how they are taken). It
 * follows the theme and opens larger on click. With `phone`, small screens
 * get the phone take (`<name>-phone-…`) instead of a shrunken desktop one.
 */
export function Screen({
  name,
  alt,
  caption,
  className,
  phone = false,
}: {
  alt: string;
  caption?: ReactNode;
  className?: string;
  name: string;
  /** A phone take of this screen exists. */
  phone?: boolean;
}) {
  return (
    <figure className={cn("not-prose my-8", className)}>
      {phone ? (
        <div className={cn("mx-auto max-w-[390px] sm:hidden", SCREEN_MAT)}>
          <ScreenPair alt={alt} file={`${name}-phone`} phone />
        </div>
      ) : null}
      <div className={cn(SCREEN_MAT, phone && "hidden sm:block")}>
        <ScreenPair alt={alt} file={name} phone={false} />
      </div>
      <Caption>{caption}</Caption>
    </figure>
  );
}
