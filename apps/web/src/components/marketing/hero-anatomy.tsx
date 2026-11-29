"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useEffect, useRef } from "react";

import deploySvg from "@/assets/anatomy/deploy.svg";
import "@/components/anatomy/anatomy.css";
import "./hero-anatomy.css";
import { FIGURES } from "@/components/anatomy/figures.generated";
import {
	clamp,
	follow,
	iso,
	type Live,
	light,
	lineBetween,
	moveBy,
	type Point,
	part,
	parts,
	run,
	type Spring,
	settle,
} from "@/components/anatomy/runtime";

/** One labelled part of the server in the hero diagram. */
export interface HeroPart {
	detail: string;
	label: string;
}

/** The labelled parts, in the order the callouts are numbered. */
export type HeroParts = Record<CalloutId, HeroPart>;

type CalloutId =
	| "agent"
	| "firewall"
	| "game"
	| "machine"
	| "player"
	| "volume";

interface Callout {
	/** The world point the leader line starts from, before the part is lifted. */
	at: Point;
	id: CalloutId;
	/** Where the label sits, in drawing pixels from the anchor. */
	offset: [number, number];
	/** The piece of the kit the anchor rides on, if it moves. */
	piece: string | null;
	/** Which edge of the label touches the leader line. */
	side: "left" | "right";
}

const DATA = FIGURES.deploy.data;
const WIDTH = FIGURES.deploy.width;
const HEIGHT = FIGURES.deploy.height;

/**
 * Anchors measured from `apps/web/anatomy/deploy.mjs` and `parts.mjs`: the
 * front of the firewall, the machine's front face, the agent's antenna, the
 * top of the world disk and of the cartridge, and the player's mat.
 */
const CALLOUTS: readonly Callout[] = [
	{
		at: [-17, -6, 52],
		id: "agent",
		offset: [-150, -34],
		piece: "agent",
		side: "right",
	},
	{
		at: [-28, 18, 14],
		id: "machine",
		offset: [-150, 30],
		piece: "machine",
		side: "right",
	},
	{
		at: [-46, 38, 6],
		id: "firewall",
		offset: [-110, 74],
		piece: "firewall",
		side: "right",
	},
	{
		at: [57, -8, 49],
		id: "volume",
		offset: [130, -46],
		piece: "volume",
		side: "left",
	},
	{
		at: [71, 8, 37],
		id: "game",
		offset: [130, 22],
		piece: "game",
		side: "left",
	},
	{
		at: [22, 57, 10],
		id: "player",
		offset: [-70, 150],
		piece: null,
		side: "right",
	},
];

/** How far each piece floats above its seat in the exploded view. */
const LIFT: Record<string, number> = {
	agent: 40,
	firewall: 0,
	game: 46,
	machine: 16,
	volume: 26,
};

/** One loop: apart, then built in deploy order, online, then apart again. */
const PERIOD = 12;
const BUILD = 4.2;
const BUILD_GAP = 0.32;
const ONLINE = 0.7;
const PLAYER = 0.6;
const APART = 10.4;
const APART_GAP = 0.12;
const STIFF = 26;
const FAN_SPEED = 5;
const BOB = 1.6;
const PAWN_RISE = 26;

function fanPath([cx, cy, z]: Point, angle: number): string {
	let d = "";
	for (let blade = 0; blade < 5; blade += 1) {
		const a = angle + (blade / 5) * Math.PI * 2;
		const b = a + 0.5;
		d += lineBetween(
			DATA.P,
			[cx + Math.cos(a) * 2.6, cy + Math.sin(a) * 2.6, z],
			[cx + Math.cos(b) * 8, cy + Math.sin(b) * 8, z]
		);
	}
	return d;
}

interface Overlay {
	dots: SVGCircleElement[];
	labels: HTMLElement[];
	lines: SVGLineElement[];
}

/**
 * The deploy kit as an exploded anatomy drawing. At rest every part floats
 * above its seat with a label; then the parts land in the order a deploy
 * builds them, the lamps turn on and a player arrives. Hovering holds the
 * built, online pose. Reduced motion keeps the exploded drawing still.
 */
function heroLive(
	svg: SVGSVGElement,
	overlay: Overlay
): Live & { replay: () => void } {
	const { P, order } = DATA;
	const pieces = order.map((name) => parts(svg, `[data-piece="${name}"]`));
	const fan = part(svg, '[data-part="fan"]');
	const pawn = part(svg, '[data-part="pawn"]');
	const lamps = ["agent", "dock", "machine", "port"].map((name) =>
		part(svg, `[data-lamp="${name}"]`)
	);
	const count = order.length;
	const built = BUILD + (count - 1) * BUILD_GAP;
	const online = built + ONLINE;

	let clock = 0;
	let time = 0;
	let springs: Spring[] = [];
	let here = 0;
	let angle = 0;
	let spin = 0;
	let hovered = false;

	const reset = () => {
		clock = 0;
		time = 0;
		springs = order.map(() => ({ at: 0, rate: 0 }));
		here = 0;
		angle = 0;
		spin = 0;
	};

	/** 1 when a piece sits on its seat, 0 when it floats in the exploded view. */
	const wanted = (index: number) => {
		if (hovered) {
			return 1;
		}
		const landed = clock >= BUILD + index * BUILD_GAP;
		const lifted = clock >= APART + (count - 1 - index) * APART_GAP;
		return landed && !lifted ? 1 : 0;
	};

	const isOnline = () =>
		hovered
			? clock >= online || clock < BUILD
			: clock >= online && clock < APART;

	const step = (dt: number, isHovered: boolean) => {
		if (isHovered && !hovered && clock < BUILD) {
			// Hovering an exploded drawing builds it right away.
			clock = BUILD;
		}
		hovered = isHovered;
		time += dt;
		clock = hovered && clock >= online ? clock : (clock + dt) % PERIOD;
		for (const [index, spring] of springs.entries()) {
			settle(spring, wanted(index), dt, STIFF);
		}
		const live = isOnline();
		spin = follow(spin, live ? FAN_SPEED : 0, dt, 0.5);
		angle += spin * dt;
		here = follow(
			here,
			live && (hovered || clock >= online + PLAYER) ? 1 : 0,
			dt,
			0.2
		);
	};

	const liftOf = (name: string | null, index: number) => {
		if (!name) {
			return 0;
		}
		const at = springs[index]?.at ?? 0;
		const float = Math.sin(time * 1.3 + index * 1.7) * BOB * (1 - at);
		return (1 - at) * (LIFT[name] ?? 0) + (LIFT[name] ? float : 0);
	};

	const draw = () => {
		for (const [index, group] of pieces.entries()) {
			const name = order[index] ?? "";
			const transform = moveBy(P, [0, 0, liftOf(name, index)]);
			for (const element of group) {
				element.setAttribute("transform", transform);
				element.removeAttribute("opacity");
			}
		}
		fan.setAttribute("d", fanPath(DATA.fan, angle));
		const pawnAt = clamp(here, 0, 1);
		pawn.setAttribute("opacity", (0.35 + pawnAt * 0.65).toFixed(3));
		pawn.setAttribute(
			"transform",
			moveBy(P, [0, 0, (1 - pawnAt) * PAWN_RISE * 0.4])
		);
		const live = isOnline();
		for (const lamp of lamps) {
			light(lamp, live);
		}
		for (const [index, callout] of CALLOUTS.entries()) {
			const pieceIndex = callout.piece ? order.indexOf(callout.piece) : -1;
			const lift =
				callout.id === "player"
					? (1 - pawnAt) * PAWN_RISE * 0.4
					: liftOf(callout.piece, pieceIndex);
			const [x, y] = iso(
				[callout.at[0], callout.at[1], callout.at[2] + lift],
				P
			);
			const lx = x + callout.offset[0];
			const ly = y + callout.offset[1];
			const line = overlay.lines[index];
			const dot = overlay.dots[index];
			const label = overlay.labels[index];
			line?.setAttribute("x1", x.toFixed(1));
			line?.setAttribute("y1", y.toFixed(1));
			line?.setAttribute("x2", lx.toFixed(1));
			line?.setAttribute("y2", ly.toFixed(1));
			dot?.setAttribute("cx", x.toFixed(1));
			dot?.setAttribute("cy", y.toFixed(1));
			if (label) {
				label.style.left = `${((lx / WIDTH) * 100).toFixed(2)}%`;
				label.style.top = `${((ly / HEIGHT) * 100).toFixed(2)}%`;
			}
		}
	};

	const replay = () => {
		clock = BUILD - 0.6;
		for (const spring of springs) {
			spring.at = 0;
			spring.rate = 0;
		}
		here = 0;
	};

	return { draw, replay, reset, step };
}

/** Event the game picker sends to rebuild the drawing for another game. */
const REPLAY_EVENT = "hero-anatomy:replay";

async function loadSvg(signal: AbortSignal): Promise<SVGSVGElement | null> {
	const response = await fetch(deploySvg.src, { signal });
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
	svg.removeAttribute("role");
	svg.removeAttribute("aria-label");
	svg.setAttribute("aria-hidden", "true");
	return svg;
}

/**
 * The hero's anatomy diagram: every part a deploy builds, pulled apart and
 * labelled with the picked game's real port, storage and memory.
 */
export function HeroAnatomy({
	parts: labels,
	replayKey,
	className,
}: {
	parts: HeroParts;
	/** Changes when another game is picked, which rebuilds the drawing. */
	replayKey: string;
	className?: string;
}) {
	const stage = useRef<HTMLDivElement>(null);
	const drawing = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const element = stage.current;
		const holder = drawing.current;
		if (!(element && holder)) {
			return;
		}
		const controller = new AbortController();
		let stop: (() => void) | null = null;
		let onReplay: (() => void) | null = null;
		const start = async () => {
			try {
				const svg = await loadSvg(controller.signal);
				if (!svg || controller.signal.aborted) {
					return;
				}
				holder.replaceChildren(svg);
				const live = heroLive(svg, {
					dots: [
						...element.querySelectorAll<SVGCircleElement>(
							".hero-anatomy-leaders circle"
						),
					],
					labels: [
						...element.querySelectorAll<HTMLElement>(".hero-anatomy-label"),
					],
					lines: [
						...element.querySelectorAll<SVGLineElement>(
							".hero-anatomy-leaders line"
						),
					],
				});
				onReplay = () => live.replay();
				element.addEventListener(REPLAY_EVENT, onReplay);
				stop = run(element, live);
			} catch {
				// The labels stay in the legend; nothing else depends on the drawing.
			}
		};
		start();
		return () => {
			controller.abort();
			stop?.();
			if (onReplay) {
				element.removeEventListener(REPLAY_EVENT, onReplay);
			}
		};
	}, []);

	const shownKey = useRef(replayKey);
	useEffect(() => {
		if (shownKey.current === replayKey) {
			return;
		}
		shownKey.current = replayKey;
		stage.current?.dispatchEvent(new Event(REPLAY_EVENT));
	}, [replayKey]);

	return (
		<div className={cn("min-w-0", className)}>
			<div
				aria-label={`An exploded drawing of one server: ${CALLOUTS.map((c) => `${labels[c.id].label}, ${labels[c.id].detail}`).join("; ")}.`}
				className="anatomy hero-anatomy"
				ref={stage}
				role="img"
				style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}
			>
				<div ref={drawing} />
				<svg
					aria-hidden="true"
					className="hero-anatomy-leaders"
					viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				>
					{CALLOUTS.map((callout) => (
						<g key={callout.id}>
							<line />
							<circle r="2.6" />
						</g>
					))}
				</svg>
				{CALLOUTS.map((callout, index) => (
					<div
						aria-hidden="true"
						className="hero-anatomy-label"
						data-side={callout.side}
						key={callout.id}
					>
						<span
							className="hero-anatomy-number"
							style={{ "--n": index } as React.CSSProperties}
						>
							{index + 1}
						</span>
						<span className="hero-anatomy-text">
							<span className="font-medium text-foreground">
								{labels[callout.id].label}
							</span>
							<span className="text-muted-foreground" key={replayKey}>
								{labels[callout.id].detail}
							</span>
						</span>
					</div>
				))}
			</div>
			{/* Phones: the drawing keeps its numbers, the words move below it. */}
			<ol
				aria-hidden="true"
				className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 text-sm md:hidden"
			>
				{CALLOUTS.map((callout, index) => (
					<li className="flex gap-2.5" key={callout.id}>
						<span
							className="hero-anatomy-number"
							style={{ "--n": index } as React.CSSProperties}
						>
							{index + 1}
						</span>
						<span className="min-w-0">
							<span className="block font-medium">
								{labels[callout.id].label}
							</span>
							<span className="block text-muted-foreground">
								{labels[callout.id].detail}
							</span>
						</span>
					</li>
				))}
			</ol>
		</div>
	);
}
