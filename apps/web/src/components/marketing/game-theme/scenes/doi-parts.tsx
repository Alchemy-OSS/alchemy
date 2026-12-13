/**
 * Pieces of the Day of Infamy scene: pine rows, shattered trunks, a ruined
 * chapel, a knocked-out tank and a foxhole. Colours are CSS variables
 * (`--doi-*` in themes/doi.css).
 */

/** One path of pines, each three stacked tiers, as [x, base, height]. */
export function pines(list: number[][]) {
	return list
		.map(([x, y, h]) => {
			const w = h * 0.36;
			const tier = (top: number, half: number, bottom: number) =>
				`M${x} ${Math.round(top)}L${Math.round(x + half)} ${Math.round(bottom)}H${Math.round(x - half)}z`;
			return [
				tier(y - h, w * 0.55, y - h * 0.5),
				tier(y - h * 0.72, w * 0.8, y - h * 0.22),
				tier(y - h * 0.45, w, y),
				`M${x - 3} ${y}h6v${Math.round(h * 0.08)}h-6z`,
			].join("");
		})
		.join("");
}

/** Shattered trunks: straight, bare, splintered tops, with a stub branch. */
export function Trunks({ list }: { list: number[][] }) {
	const d = list
		.map(
			([x, top, w]) =>
				`M${x} 440V${top + 10}l${w * 0.3} -10 ${w * 0.3} 14 ${w * 0.4}-8V440z`
		)
		.join("");
	const twigs = list
		.map(
			([x, top, w]) => `M${x + w} ${top + 60}l18-16M${x} ${top + 110}l-16-12`
		)
		.join("");
	return (
		<g>
			<path
				d={twigs}
				stroke="var(--doi-trunk)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<path d={d} fill="var(--doi-trunk)" />
		</g>
	);
}

/** A stone chapel with its roof fallen in, a broken bell-cote and lit windows. */
export function Chapel({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0 120V40L60-6l26 22 8-10 18 30 22-4 26 18v70z"
				fill="var(--doi-stone)"
			/>
			<path d="M160 120V50h80v70z" fill="var(--doi-stone-shade)" />
			<path d="M160 50l20-14 16 8 12-12 32 18z" fill="var(--doi-stone-shade)" />
			<path d="M40 6V-46h22V6z" fill="var(--doi-stone)" />
			<path d="M40-46l6-8 6 4 4-6 6 10z" fill="var(--doi-stone)" />
			<path d="M46-30a5 5 0 0 1 10 0v14h-10z" fill="var(--doi-window)" />
			<circle cx="72" cy="58" fill="var(--doi-window-halo)" r="40" />
			<path
				d="M24 100V68a10 12 0 0 1 20 0v32zM62 100V58a10 12 0 0 1 20 0v42zM100 100V68a10 12 0 0 1 20 0v32z"
				fill="var(--doi-window)"
			/>
			<path d="M182 120V86a14 14 0 0 1 28 0v34z" fill="var(--doi-opening)" />
			<path
				d="M66 2l40 40M88 16l26 34M120 36l20 30"
				stroke="var(--doi-beam)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<path
				d="M-4 40L60-6l26 22M86 16l8-10 18 30 22-4 26 18M160 50l20-14 16 8 12-12 32 18M40-46l6-8 6 4 4-6 6 10"
				fill="none"
				stroke="var(--doi-snow)"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="5"
			/>
		</g>
	);
}

/** A knocked-out tank: hull, tracks, the turret slewed and the gun dipped. */
export function Tank({ x, y }: { x: number; y: number }) {
	const wheels = [24, 52, 80, 108, 136, 164];
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0 0c-8 0-12-10-6-18L10-34h170l14 16c6 8 2 18-6 18z"
				fill="var(--doi-tank-dark)"
			/>
			<g fill="var(--doi-tank)">
				{wheels.map((cx) => (
					<circle cx={cx} cy="-14" key={cx} r="10" />
				))}
			</g>
			<path d="M4-34L20-60h150l20 26z" fill="var(--doi-tank)" />
			<path d="M70-60l10-28h50l14 28z" fill="var(--doi-tank-dark)" />
			<path d="M140-78l70 22-2 7-72-18z" fill="var(--doi-tank-dark)" />
			<path
				d="M20-60h150M80-88h50M8-34h182"
				stroke="var(--doi-snow)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<circle cx="60" cy="-48" fill="var(--doi-scorch)" r="8" />
		</g>
	);
}

/** A foxhole: a dug pit with a log roof, a rim of snow and a small fire. */
export function Foxhole({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cx="80" cy="0" fill="var(--doi-snow)" rx="100" ry="22" />
			<ellipse cx="80" cy="4" fill="var(--doi-pit)" rx="64" ry="12" />
			<circle
				className="game-pulse"
				cx="56"
				cy="0"
				fill="var(--doi-fire-halo)"
				r="22"
			/>
			<path d="M50 4l4-10 4 6 4-8 4 12z" fill="var(--doi-fire)" />
			<path
				d="M84-6h80M90-14h72"
				stroke="var(--doi-log)"
				strokeLinecap="round"
				strokeWidth="8"
			/>
			<path
				d="M88-22h70"
				stroke="var(--doi-snow)"
				strokeLinecap="round"
				strokeWidth="6"
			/>
			<path d="M20-6a14 10 0 0 1 28 0z" fill="var(--doi-helmet)" />
		</g>
	);
}
