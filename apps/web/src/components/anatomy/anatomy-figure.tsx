"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useEffect, useRef } from "react";

import backupsSvg from "@/assets/anatomy/backups.svg";
import deploySvg from "@/assets/anatomy/deploy.svg";
import sleepSvg from "@/assets/anatomy/sleep.svg";

import "./anatomy.css";
import { FIGURES } from "./figures.generated";
import { type FigureId, LIVES } from "./lives";
import { type Live, run } from "./runtime";

/** The drawings are static files, fetched once and then moved by a few groups. */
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
	signal: AbortSignal
): Promise<SVGSVGElement | null> {
	const response = await fetch(SOURCES[id].src, { signal });
	if (!response.ok) {
		return null;
	}
	const parsed = new DOMParser().parseFromString(
		await response.text(),
		"image/svg+xml"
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
 * One isometric figure, straight on the page with no card behind it. It explains a part of the product as a small
 * machine and carries no words of its own: the page text beside it does that.
 * It runs while it is on screen and reacts to the pointer.
 */
export function AnatomyFigure({
	id,
	className,
}: {
	id: FigureId;
	className?: string;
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
			className={cn("anatomy", className)}
			ref={stage}
			role="img"
			style={{ aspectRatio: `${figure.width} / ${figure.height}` }}
		/>
	);
}
