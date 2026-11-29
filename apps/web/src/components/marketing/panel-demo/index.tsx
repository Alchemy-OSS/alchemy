"use client";

import { MoreHorizontal, RotateCw, Square } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import type { Act } from "@/components/stageshow/kit/act";
import { Button } from "@/components/stageshow/kit/controls/Button";
import { Tabs } from "@/components/stageshow/kit/controls/Tabs";
import type { Theme } from "@/components/stageshow/kit/looks";
import { Count } from "@/components/stageshow/kit/motion/Count";
import { Roll } from "@/components/stageshow/kit/motion/Roll";
import { Meter } from "@/components/stageshow/kit/parts/Meter";
import { Spinner } from "@/components/stageshow/kit/parts/Spinner";
import { Stage } from "@/components/stageshow/kit/stage";
import { Bar, Text, Window } from "@/components/stageshow/kit/window";

import "./panel.css";

/*
 * The server panel on its Console tab, as a short animated demo: a restart
 * from the browser. Built with the Stageshow kit (see
 * `components/stageshow/NOTICE.md`) and checked with its film script; the
 * notes of that check are in `REHEARSAL.md` beside this file.
 *
 * Beats: the cursor presses Restart; the status rolls to Stopping, the two
 * players leave and the log says why; the status rolls to Starting and the
 * boot lines arrive; "Done" lands as the status goes back to Running; the
 * players come back one by one. After a 2s hold the loop restarts.
 *
 * What it copies from the product (`components/panel`): the header (name,
 * status as a dot and a word, power buttons), the strip of four meters that
 * sits over every tab, the underlined tab row, and the console card (a
 * "Live" bar, the dark log, then the quick commands and the command field).
 * When one of those changes, change it here too.
 *
 * The log is a conveyor. It opens on the seven lines of the last restart and
 * every loop writes the same seven under them, so the frame the loop ends on
 * is the frame it began on: the reset is a snap nobody can see.
 *
 * Framing: the window is whole at the top and the sides and dissolves at its
 * foot, over the quick commands and the command field, which are filler
 * here. Everything the story touches is above the fade.
 */

type Power = "running" | "stopping" | "starting";
interface Scene {
	pending: boolean;
	players: number;
	power: Power;
	shown: number;
}

const initial: Scene = {
	pending: false,
	players: 2,
	power: "running",
	shown: 0,
};

/** The line the log ends on; it is also the one showing above the fold of the log. */
const LAST_LINE = "Rin joined the game";
const LINES = [
	"Stopping the server",
	"Saving chunks for level 'world'",
	"Starting minecraft server version 1.21.4",
	"Preparing spawn area: 84%",
	'Done (6.214s)! For help, type "help"',
	"Ayla joined the game",
	LAST_LINE,
] as const;
const DONE = 4;

const STATUS: Record<Power, string> = {
	running: "Running",
	starting: "Starting",
	stopping: "Stopping",
};
const TABS = [
	"Overview",
	"Console",
	"Files",
	"Players",
	"Mods",
	"Backups",
	"Settings",
];
const SLOTS = 20;

/** Where the pointer waits: bare surface beside the name, a short trip from Restart. */
const REST = { compact: { x: 272, y: 70 }, wide: { x: 452, y: 84 } };
/** Lines of the log in view; one more shows above them, under the fade. */
const VISIBLE = { compact: 6, wide: 7 };
const LINE = 22;

async function script(a: Act<Scene>) {
	await a.wait(1000);
	// Past the end of the word and low, so the pointer covers neither the word
	// nor the spinner that answers the press.
	await a.click({ at: "restart", x: 0.9, y: 0.74 });
	a.mark("restart");
	await a.set({ pending: true, power: "stopping" });
	await a.wait(320);
	await a.set({ shown: 1 });
	await a.wait(520);
	// The players leave as the world is saved.
	await a.set({ players: 0, shown: 2 });
	await a.wait(1000);
	a.mark("starting");
	await a.set({ power: "starting", shown: 3 });
	await a.wait(820);
	await a.set({ shown: 4 });
	await a.wait(980);
	a.mark("done");
	await a.set({ pending: false, power: "running", shown: 5 });
	await a.wait(1000);
	await a.set({ players: 1, shown: 6 });
	await a.wait(640);
	a.mark("payoff");
	await a.set({ players: 2, shown: 7 });
	await a.wait(2000);
	// The log now ends on the lines it opened with: go back unseen.
	await a.snap({ shown: 0 }, "log");
	await a.move(REST[a.layout]);
}

/** The Restart button's glyph: arrow and spinner share one cell and crossfade. */
function Mark({ pending }: { pending: boolean }) {
	return (
		<span className="ap-mark" data-pending={pending || undefined}>
			<RotateCw size={14} strokeWidth={2} />
			<Spinner size={14} />
		</span>
	);
}

/** One meter of the strip: a label and its value on one line, the bar under it. */
function Gauge({
	label,
	value,
	real,
	children,
}: {
	label: string;
	value: number;
	/** The meter the story is about keeps its words at every fidelity. */
	real?: boolean;
	children: React.ReactNode;
}) {
	return (
		<div className="ap-gauge">
			<div className="ap-gauge__line">
				{real ? (
					<span className="ap-gauge__label">{label}</span>
				) : (
					<Text className="ap-gauge__label" filler w={label.length * 7}>
						{label}
					</Text>
				)}
				<span className="ap-gauge__value">{children}</span>
			</div>
			<Meter className="ap-gauge__bar" value={value} />
		</div>
	);
}

function PanelStage({ theme, host }: { theme: Theme; host: string }) {
	return (
		<Stage<Scene>
			className="ap"
			compact={{ below: 560, height: 446, width: 358 }}
			cursor={{ at: REST }}
			fidelity="realistic"
			fill
			height={556}
			initial={initial}
			poster={initial}
			script={script}
			theme={theme}
			width={760}
		>
			{(s, _rect, layout) => {
				const compact = layout === "compact";
				const offset = (LINES.length - VISIBLE[layout] + s.shown) * LINE;
				const body = (
					<div className="ap-body">
						<div className="ap-head">
							<div className="ap-id">
								<div className="ap-name">
									<span className="ap-title">survival-smp</span>
									<span className="ap-status" data-power={s.power}>
										<i className="ap-dot" />
										<Roll variant="fade">{STATUS[s.power]}</Roll>
									</span>
								</div>
								<Text className="ap-meta" filler w={212}>
									Minecraft: Java Edition · Falkenstein · 4 GB
								</Text>
							</div>
							<div className="ap-power">
								<Button
									data-target="restart"
									icon={<Mark pending={s.pending} />}
									size="large"
								>
									Restart
								</Button>
								<Button
									icon={<Square size={12} strokeWidth={2} />}
									size="large"
								>
									Stop
								</Button>
								{compact ? null : (
									<Button
										icon={<MoreHorizontal size={14} strokeWidth={2} />}
										size="large"
									/>
								)}
							</div>
						</div>

						{/* The product hides the meters on a phone, and so does the compact design. */}
						{compact ? null : (
							<div className="ap-meters">
								<Gauge label="CPU" value={0.34}>
									<Text filler w={64}>
										34% / 2 vCPU
									</Text>
								</Gauge>
								<Gauge label="Memory" value={0.62}>
									<Text filler w={76}>
										2.0 GB / 3.2 GB
									</Text>
								</Gauge>
								<Gauge label="Disk" value={0.12}>
									<Text filler w={70}>
										4.8 GB / 40 GB
									</Text>
								</Gauge>
								<Gauge label="Players" real value={s.players / SLOTS}>
									<span className="ap-count">
										<Count value={s.players} /> / {SLOTS}
									</span>
								</Gauge>
							</div>
						)}

						<div className="ap-tabs">
							<Tabs
								items={compact ? TABS.slice(0, 5) : [...TABS, "More"]}
								value={1}
							/>
						</div>

						<div className="ap-console">
							<div className="ap-bar">
								<span className="ap-live">
									<i className="ap-dot" />
									Live
								</span>
								<span className="ap-tools">
									<Bar h={6} tone={2} w={48} />
									<Bar h={6} tone={2} w={34} />
									{compact ? null : <Bar h={6} tone={2} w={74} />}
								</span>
							</div>
							<div className="ap-log" data-target="log">
								<div className="ap-view">
									<div
										className="ap-track"
										style={{ transform: `translateY(${-offset}px)` }}
									>
										{[LAST_LINE, ...LINES, ...LINES].map((line, i) => (
											<div
												className="ap-line"
												data-ok={
													(i + LINES.length - 1) % LINES.length === DONE ||
													undefined
												}
												data-on={i <= LINES.length + s.shown || undefined}
												// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that repeats its lines; the position is the identity
												key={i}
											>
												{line}
											</div>
										))}
									</div>
								</div>
							</div>
							<div className="ap-foot">
								<div className="ap-chips">
									{[30, 64, 22, 72, 78]
										.slice(0, compact ? 4 : 5)
										.map((width) => (
											<span className="ap-chip" key={width}>
												<Bar h={6} tone={2} w={width} />
											</span>
										))}
								</div>
								<div className="ap-field">
									<span className="ap-input">
										<Bar h={6} tone={2} w={110} />
									</span>
									<span className="ap-send">
										<Bar h={6} tone={2} w={34} />
									</span>
								</div>
							</div>
						</div>
					</div>
				);
				return (
					<div className="ap-mask">
						{/* On a phone the panel fills the screen, so the compact design
						    shows the page itself: a desktop window with its traffic
						    lights would be a squashed desktop there. */}
						{compact ? (
							<div className="ap-win ap-sheet">{body}</div>
						) : (
							<Window
								className="ap-win"
								url={`${host}/servers/survival-smp/console`}
								urlShape="pill"
							>
								{body}
							</Window>
						)}
					</div>
				);
			}}
		</Stage>
	);
}

/** Weights of the page font that the demo uses. */
const FONT_WEIGHTS = [400, 500, 600];
/** How long the demo waits for the font before it is drawn anyway. */
const FONT_WAIT_MS = 3000;

/**
 * The kit measures its labels once, when they first show. Drawn before the
 * page font has loaded they would be measured in the fallback font and then
 * cut off ("Restar"), so the stage waits for the font.
 */
function useFontReady(): boolean {
	const [ready, setReady] = useState(false);
	useEffect(() => {
		let live = true;
		const done = () => {
			if (live) {
				setReady(true);
			}
		};
		const timer = window.setTimeout(done, FONT_WAIT_MS);
		Promise.all(
			FONT_WEIGHTS.map((weight) =>
				document.fonts.load(`${weight} 13px "Geist"`)
			)
		).then(done, done);
		return () => {
			live = false;
			window.clearTimeout(timer);
		};
	}, []);
	return ready;
}

/**
 * The panel pillar of the home page. The stage is drawn once the theme and
 * the font are known (it takes the page's light or dark look), in a box that
 * already has its size, so nothing moves when it arrives.
 */
export function PanelDemo({ host }: { host: string }) {
	const { resolvedTheme } = useTheme();
	const mounted = useFontReady();
	return (
		<div
			aria-label="Animated example of the server panel: Restart is pressed, the console shows the server stopping and starting again, and the two players rejoin."
			// The stage switches to its phone design below 560px of width.
			className="aspect-[358/446] min-[592px]:aspect-[760/556]"
			role="img"
		>
			{mounted ? (
				<PanelStage
					host={host}
					theme={resolvedTheme === "light" ? "light" : "dark"}
				/>
			) : null}
		</div>
	);
}
