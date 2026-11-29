"use client";

import { type CSSProperties, useEffect, useRef } from "react";

import backupsSvg from "@/assets/anatomy/backups.svg";
import deploySvg from "@/assets/anatomy/deploy.svg";
import sleepSvg from "@/assets/anatomy/sleep.svg";
import { cn } from "@/lib/cn";

import "./anatomy/anatomy.css";
import { FIGURES } from "./anatomy/figures.generated";
import { type FigureId, LIVES } from "./anatomy/lives";
import { type Live, run } from "./anatomy/runtime";

/*
 * The isometric figures of the main site, in the docs. The drawings and the
 * code that moves them (`./anatomy` and `src/assets/anatomy`) are mirrored
 * from apps/web by `bun anatomy/build.mjs` there: change them in that app.
 */

const SOURCES: Record<FigureId, { src: string }> = {
  backups: backupsSvg,
  deploy: deploySvg,
  sleep: sleepSvg,
};

const MOTION: { [Id in FigureId]: (svg: SVGSVGElement) => Live } = {
  backups: (svg) => LIVES.backups(svg, FIGURES.backups.data),
  deploy: (svg) => LIVES.deploy(svg, FIGURES.deploy.data),
  sleep: (svg) => LIVES.sleep(svg, FIGURES.sleep.data),
};

async function load(
  id: FigureId,
  signal: AbortSignal,
): Promise<SVGSVGElement | null> {
  const response = await fetch(SOURCES[id].src, { signal });
  if (!response.ok) {
    return null;
  }
  const parsed = new DOMParser().parseFromString(
    await response.text(),
    "image/svg+xml",
  );
  const svg = document.importNode(parsed.documentElement, true);
  if (!(svg instanceof SVGSVGElement)) {
    return null;
  }
  // The wrapper carries the description; the drawing itself stays silent.
  svg.removeAttribute("role");
  svg.removeAttribute("aria-label");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/**
 * One isometric figure, straight on the page with no card behind it. It has
 * no words of its own: the text around it explains. It runs while it is on
 * screen and reacts to the pointer.
 */
export function AnatomyFigure({
  id,
  className,
}: {
  className?: string;
  id: FigureId;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const figure = FIGURES[id];

  useEffect(() => {
    const element = stage.current;
    if (!element) {
      return;
    }
    const controller = new AbortController();
    let stop: (() => void) | null = null;
    const start = async () => {
      try {
        const svg = await load(id, controller.signal);
        if (!svg || controller.signal.aborted) {
          return;
        }
        element.replaceChildren(svg);
        stop = run(element, MOTION[id](svg));
      } catch {
        // A figure that fails to load leaves its place empty; nothing else depends on it.
      }
    };
    start();
    return () => {
      controller.abort();
      stop?.();
    };
  }, [id]);

  return (
    <div
      aria-label={figure.label}
      className={cn("anatomy not-prose mx-auto my-8 max-w-[640px]", className)}
      ref={stage}
      role="img"
      style={
        {
          // The figure hides what is behind its solids with the page colour.
          "--anatomy-paper": "var(--color-fd-background)",
          aspectRatio: `${figure.width} / ${figure.height}`,
        } as CSSProperties
      }
    />
  );
}
