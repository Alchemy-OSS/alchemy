"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";

import {
	caretLook,
	LOOK_Y,
	moodForField,
	pointerLook,
	type SlimeMood,
} from "@/lib/auth-slime";

import "./auth-slime.css";

/** The body of the mark, without its eyes and bubble (packages/shared brand.ts). */
const BODY =
	"M6 46C6 28 18 18 32 18C46 18 58 28 58 46C58 53 53 57 46 57H18C11 57 6 53 6 46Z";

/** Nobody touched the page for this long: the slime falls asleep. */
const SLEEP_AFTER_MS = 30_000;
/** The slime wakes this long after the page is ready. */
const WAKE_AFTER_MS = 450;

/** Plays a one-shot animation (`data-hop`, `data-shake`), again if it is running. */
function play(root: HTMLElement, attribute: "data-hop" | "data-shake"): void {
	root.removeAttribute(attribute);
	// Reading the box restarts the animation when one follows another.
	root.getBoundingClientRect();
	root.setAttribute(attribute, "");
}

/** The input the slime reacts to: the focused one, or the one a focused toggle controls. */
function focusedInput(shell: Element): HTMLInputElement | null {
	const active = document.activeElement;
	if (!(active instanceof HTMLElement && shell.contains(active))) {
		return null;
	}
	if (active instanceof HTMLInputElement) {
		return active.type === "checkbox" ? null : active;
	}
	const controls = active.getAttribute("aria-controls");
	const target = controls ? document.getElementById(controls) : null;
	return target instanceof HTMLInputElement ? target : null;
}

/** Whether a change in the form is a new error (an alert, or a field turned invalid). */
function isNewError(record: MutationRecord): boolean {
	if (record.type === "attributes") {
		return (
			record.target instanceof Element &&
			record.target.getAttribute("aria-invalid") === "true"
		);
	}
	for (const node of record.addedNodes) {
		if (
			node instanceof Element &&
			(node.matches('[role="alert"]') || node.querySelector('[role="alert"]'))
		) {
			return true;
		}
	}
	return false;
}

/**
 * The Alchemy slime, alive, above the sign-in and account forms. It needs no
 * wiring: it reads focus and typing from the form around it (the closest
 * `[data-auth-shell]`).
 *
 * - Wakes up when the page is ready and falls asleep again when nobody
 *   touches the page, like a server.
 * - Follows the pointer, and what you type in a text field.
 * - Shuts its eyes while a password is typed, and peeks when it is shown.
 * - Shakes its head at an error.
 * - `bubbles` of `steps` are blown as a new account gets filled in.
 */
export function AuthSlime({
	bubbles = 0,
	className,
	happy = false,
	resting = false,
	steps = 0,
}: {
	/** Extra bubbles that are blown (0 to `steps`). */
	bubbles?: number;
	className?: string;
	/** Smiling eyes, for a step that went well. */
	happy?: boolean;
	/** Stay asleep (the page is not ready yet). */
	resting?: boolean;
	/** Extra bubbles the page can blow. */
	steps?: number;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const [mood, setMood] = useState<SlimeMood>("asleep");
	const lastBubbles = useRef(bubbles);

	useEffect(() => {
		const root = ref.current;
		if (!root) {
			return;
		}
		if (resting) {
			setMood("asleep");
			return;
		}
		const shell = root.closest("[data-auth-shell]") ?? document.body;
		let awake = false;
		let watching = false;
		let sleepTimer = 0;
		let frame = 0;

		const look = (x: number, y: number) => {
			root.style.setProperty("--look-x", x.toFixed(2));
			root.style.setProperty("--look-y", y.toFixed(2));
		};
		const read = () => {
			if (!awake) {
				return;
			}
			const input = focusedInput(shell);
			const next = moodForField(
				input
					? {
							autoComplete: input.autocomplete,
							type: input.type,
							valueLength: input.value.length,
						}
					: null
			);
			watching = next !== "idle";
			if (next === "watch" && input) {
				look(caretLook(input.value.length), LOOK_Y);
			} else if (next === "peek") {
				look(0, LOOK_Y);
			} else if (next === "shy") {
				look(0, 0);
			}
			setMood(next);
		};
		const sleep = () => {
			awake = false;
			watching = false;
			look(0, 0);
			setMood("asleep");
		};
		const touch = () => {
			window.clearTimeout(sleepTimer);
			sleepTimer = window.setTimeout(sleep, SLEEP_AFTER_MS);
			if (!awake) {
				awake = true;
				play(root, "data-hop");
				read();
			}
		};
		// A click can swap a password between hidden and shown; read after React
		// has rendered it.
		const readSoon = () => {
			touch();
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				frame = requestAnimationFrame(read);
			});
		};
		const onPointerMove = (event: PointerEvent) => {
			touch();
			if (watching) {
				return;
			}
			const box = root.getBoundingClientRect();
			const [x, y] = pointerLook(
				event.clientX - (box.left + box.width / 2),
				event.clientY - (box.top + box.height * 0.6)
			);
			look(x, y);
		};

		const observer = new MutationObserver((records) => {
			if (records.some(isNewError)) {
				play(root, "data-shake");
			}
		});
		observer.observe(shell, {
			attributeFilter: ["aria-invalid"],
			attributes: true,
			childList: true,
			subtree: true,
		});

		const wakeTimer = window.setTimeout(touch, WAKE_AFTER_MS);
		window.addEventListener("pointermove", onPointerMove, { passive: true });
		window.addEventListener("keydown", touch);
		document.addEventListener("focusin", readSoon);
		document.addEventListener("focusout", readSoon);
		document.addEventListener("input", readSoon);
		document.addEventListener("click", readSoon);

		return () => {
			observer.disconnect();
			window.clearTimeout(wakeTimer);
			window.clearTimeout(sleepTimer);
			cancelAnimationFrame(frame);
			window.removeEventListener("pointermove", onPointerMove);
			window.removeEventListener("keydown", touch);
			document.removeEventListener("focusin", readSoon);
			document.removeEventListener("focusout", readSoon);
			document.removeEventListener("input", readSoon);
			document.removeEventListener("click", readSoon);
		};
	}, [resting]);

	// A new bubble: the slime hops as it blows it.
	useEffect(() => {
		const root = ref.current;
		const grew = bubbles > lastBubbles.current;
		lastBubbles.current = bubbles;
		if (!(root && grew)) {
			return;
		}
		play(root, "data-hop");
	}, [bubbles]);

	const onAnimationEnd = useCallback(
		(event: React.AnimationEvent<SVGSVGElement>) => {
			if (event.target !== event.currentTarget) {
				return;
			}
			ref.current?.removeAttribute("data-hop");
			ref.current?.removeAttribute("data-shake");
		},
		[]
	);

	const shown = happy && mood !== "asleep" ? "happy" : mood;

	return (
		<div
			aria-hidden
			className={cn("auth-slime", className)}
			data-mood={shown}
			ref={ref}
		>
			<svg
				aria-hidden
				className="auth-slime-figure"
				onAnimationEnd={onAnimationEnd}
				viewBox="4 1 56 58"
				xmlns="http://www.w3.org/2000/svg"
			>
				<g className="auth-slime-body">
					<path d={BODY} fill="currentColor" />
					<g className="auth-slime-eyes">
						<rect
							className="auth-slime-eye"
							height="11"
							rx="3.25"
							width="6.5"
							x="21"
							y="34"
						/>
						<rect
							className="auth-slime-eye"
							height="11"
							rx="3.25"
							width="6.5"
							x="36.5"
							y="34"
						/>
						{/* Closed: asleep, or smiling. */}
						<path
							className="auth-slime-lid auth-slime-lid-closed"
							d="M21 39.17A4 4 0 0 1 27.5 39.17M36.5 39.17A4 4 0 0 1 43 39.17"
						/>
						{/* Squeezed shut: not looking at your password. */}
						<path
							className="auth-slime-lid auth-slime-lid-shut"
							d="M21.6 35.6L27 39.6L21.6 43.6M42.4 35.6L37 39.6L42.4 43.6"
						/>
					</g>
				</g>
			</svg>
			<span className="auth-slime-bubble auth-slime-bubble-own" />
			{Array.from({ length: steps }, (_, index) => (
				<span
					className="auth-slime-bubble auth-slime-bubble-extra"
					data-on={index < bubbles ? "" : undefined}
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of identical bubbles
					key={index}
					style={{ "--n": index + 1 } as React.CSSProperties}
				/>
			))}
		</div>
	);
}
