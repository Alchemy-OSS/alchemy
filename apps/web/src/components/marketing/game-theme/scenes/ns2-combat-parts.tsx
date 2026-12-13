/**
 * Pieces of the NS2: Combat scene: the reactor core, the upgrade station, an
 * alien nest, a marine at the moment he levels up, a pouncing alien, cover
 * blocks and the floating upgrade badges. Colours are CSS variables
 * (`--nsc-*` in themes/ns2-combat.css).
 */

/** Three stacked rank chevrons pointing up, the lowest at y. */
export function Chevrons({
	size,
	x,
	y,
}: {
	size: number;
	x: number;
	y: number;
}) {
	const half = size;
	const rise = Math.round(size * 0.7);
	const d = [0, 1, 2]
		.map((step) => {
			const base = y - step * (rise + 6);
			return `M${x - half} ${base}L${x} ${base - rise}L${x + half} ${base}v7L${x} ${base - rise + 7}L${x - half} ${base + 7}z`;
		})
		.join("");
	return <path d={d} fill="var(--nsc-xp)" />;
}

/** A hexagonal upgrade badge with a chevron or a plus mark, hanging in the air. */
export function UpgradeBadge({
	mark,
	r,
	x,
	y,
}: {
	mark: "chevron" | "plus";
	r: number;
	x: number;
	y: number;
}) {
	const points = [0, 1, 2, 3, 4, 5]
		.map((corner) => {
			const angle = (Math.PI / 3) * corner + Math.PI / 6;
			return `${Math.round(x + r * Math.cos(angle))} ${Math.round(y + r * Math.sin(angle))}`;
		})
		.join("L");
	const s = Math.round(r * 0.42);
	const t = Math.max(3, Math.round(r * 0.16));
	const inner =
		mark === "chevron"
			? `M${x - s} ${y + 4}L${x} ${y - s + 4}L${x + s} ${y + 4}v${t}L${x} ${y - s + 4 + t}L${x - s} ${y + 4 + t}z`
			: `M${x - t / 2} ${y - s}h${t}v${s - t / 2}h${s - t / 2}v${t}h${-(s - t / 2)}v${s - t / 2}h${-t}v${-(s - t / 2)}h${-(s - t / 2)}v${-t}h${s - t / 2}z`;
	return (
		<g>
			<circle cx={x} cy={y} fill="var(--nsc-xp-halo)" r={r + 10} />
			<path d={`M${points}z`} fill="var(--nsc-badge)" />
			<path d={inner} fill="var(--nsc-badge-mark)" />
		</g>
	);
}

/** The reactor core: a banded column round a white-hot slot, on its plinth. */
export function Core({ x }: { x: number }) {
	const rings = [140, 190, 240, 290];
	return (
		<g>
			<ellipse
				className="game-pulse"
				cx={x}
				cy="206"
				fill="var(--nsc-core-halo)"
				rx="128"
				ry="156"
			/>
			<path
				d={`M${x - 46} 150C${x - 110} 150 ${x - 130} 120 ${x - 210} 120M${x + 46} 150C${x + 110} 150 ${x + 130} 120 ${x + 210} 120M${x - 46} 270C${x - 100} 270 ${x - 120} 292 ${x - 180} 292M${x + 46} 270C${x + 100} 270 ${x + 120} 292 ${x + 180} 292`}
				fill="none"
				stroke="var(--nsc-pipe)"
				strokeWidth="14"
			/>
			<path d={`M${x - 20} 90V30h40v60z`} fill="var(--nsc-core-shade)" />
			<path d={`M${x - 64} 110l16-20h96l16 20z`} fill="var(--nsc-ring)" />
			<path d={`M${x - 52} 330V110h104v220z`} fill="var(--nsc-core-shell)" />
			<path d={`M${x + 26} 330V110h26v220z`} fill="var(--nsc-core-shade)" />
			<path d={`M${x - 14} 312V126h28v186z`} fill="var(--nsc-core)" />
			<path
				className="game-pulse"
				d={`M${x - 4} 306V132h8v174z`}
				fill="var(--nsc-core-hot)"
			/>
			<path
				d={rings.map((y) => `M${x - 60} ${y}h120v12h-120z`).join("")}
				fill="var(--nsc-ring)"
			/>
			<path
				d={rings
					.map((y) => `M${x - 54} ${y + 4}h8v4h-8zM${x + 46} ${y + 4}h8v4h-8z`)
					.join("")}
				fill="var(--nsc-red)"
			/>
		</g>
	);
}

/** The marine upgrade station: a locker with a lit screen and weapon racks. */
export function Armory({ x }: { x: number }) {
	return (
		<g>
			<path d={`M${x - 52} 352V282h104v70z`} fill="var(--nsc-armory)" />
			<path
				d={`M${x - 60} 284l10-14h100l10 14z`}
				fill="var(--nsc-armory-dark)"
			/>
			<path d={`M${x + 30} 352V284h22v68z`} fill="var(--nsc-armory-dark)" />
			<rect
				fill="var(--nsc-screen)"
				height="26"
				width="66"
				x={x - 44}
				y="292"
			/>
			<path
				d={`M${x - 24} 312l13-10 13 10v5l-13-10-13 10zM${x - 24} 304l13-10 13 10v5l-13-10-13 10z`}
				fill="var(--nsc-armory-dark)"
			/>
			<path
				d={`M${x - 44} 326h14v22h-14zM${x - 24} 326h14v22h-14zM${x - 4} 326h14v22h-14z`}
				fill="var(--nsc-armory-dark)"
			/>
			<path d={`M${x - 52} 270h104v-6h-104z`} fill="var(--nsc-lamp)" />
		</g>
	);
}

/** An alien nest: swollen pods round a glowing heart, growth at its foot. */
export function Nest({ x }: { x: number }) {
	return (
		<g>
			<ellipse
				className="game-pulse"
				cx={x}
				cy="312"
				fill="var(--nsc-alien-halo)"
				rx="92"
				ry="56"
			/>
			<path
				d={`M${x - 96} 354q6-40 40-48q4-40 50-44q44 2 52 42q36 8 40 50z`}
				fill="var(--nsc-growth)"
			/>
			<ellipse
				cx={x - 40}
				cy="324"
				fill="var(--nsc-growth-dark)"
				rx="22"
				ry="26"
			/>
			<ellipse
				cx={x + 42}
				cy="328"
				fill="var(--nsc-growth-dark)"
				rx="20"
				ry="22"
			/>
			<ellipse cx={x} cy="300" fill="var(--nsc-alien-dark)" rx="20" ry="26" />
			<ellipse cx={x} cy="304" fill="var(--nsc-alien-glow)" rx="8" ry="12" />
			<path
				d={`M${x - 70} 312q-10-30 6-58M${x + 64} 316q16-26 2-60M${x - 20} 276q-6-26 10-44`}
				fill="none"
				stroke="var(--nsc-growth-dark)"
				strokeLinecap="round"
				strokeWidth="6"
			/>
		</g>
	);
}

/** A marine side on, facing right, firing; feet at (x, y). */
export function Marine({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-30-92h13v36h-13z" fill="var(--nsc-marine-dark)" />
			<path d="M-14 0l3-46h15l-2 46z" fill="var(--nsc-marine-dark)" />
			<path d="M2 0l-6-24 6-22h16l-4 22 8 24z" fill="var(--nsc-marine)" />
			<path d="M-20 0h22v-7h-22zM2 0h26v-7H2z" fill="var(--nsc-gun)" />
			<path d="M-17-44h38v-12h-38z" fill="var(--nsc-marine-dark)" />
			<path d="M-19-54l-2-34 8-8h28l8 8-2 34z" fill="var(--nsc-marine)" />
			<path d="M-8-88h20l4 6v18h-26v-18z" fill="var(--nsc-marine-light)" />
			<path
				d="M-16-94a14 12 0 0 1 28 0v6h-28z"
				fill="var(--nsc-marine-light)"
			/>
			<path d="M-10-98v-14a12 12 0 0 1 24 0v14z" fill="var(--nsc-marine)" />
			<path d="M4-110h12v7h-12z" fill="var(--nsc-visor)" />
			<path d="M-10-78h12v12h-12zM0-78h66v9H0z" fill="var(--nsc-gun)" />
			<path d="M20-69h9v12h-9zM66-76h12v5h-12z" fill="var(--nsc-gun)" />
			<path d="M4-86l20 10-4 8-21-10z" fill="var(--nsc-marine-light)" />
			<path
				className="game-pulse"
				d="M80-74l8-11 3 8 14-2-10 7 12 6-14 1-4 9-4-10z"
				fill="var(--nsc-flash)"
			/>
		</g>
	);
}

/** A sleek four-legged alien in mid-pounce, facing left, at (x, y). */
export function Pouncer({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cx="4" cy="2" fill="var(--nsc-alien-halo)" rx="84" ry="34" />
			<path d="M54 10q34 4 66-18q-22 26-64 28z" fill="var(--nsc-alien)" />
			<path d="M28 10l30 24-5 5-33-22z" fill="var(--nsc-alien-spine)" />
			<path d="M-26 8l-30 20 4 5 32-18z" fill="var(--nsc-alien-spine)" />
			<path
				d="M-46 0q10-24 48-21q40 3 58 15q-30 3-52 15q-32 10-54-9z"
				fill="var(--nsc-alien)"
			/>
			<path
				d="M-14 6l-30 22 5 5 32-19zM38 8l34 18-4 6-36-16z"
				fill="var(--nsc-alien)"
			/>
			<path
				d="M-20-18l6-13 5 13zM0-21l6-13 5 13zM20-18l6-11 5 11z"
				fill="var(--nsc-alien-spine)"
			/>
			<path
				d="M-44-6q-14-8-30-2l6 4q-14 0-20 8l28-2z"
				fill="var(--nsc-alien)"
			/>
			<path d="M-46 4l-30 10 8-12z" fill="var(--nsc-alien-spine)" />
			<path
				d="M-70-4l-6 6M-62-6l-4 6"
				stroke="var(--nsc-alien-light)"
				strokeWidth="3"
			/>
			<circle cx="-40" cy="-6" fill="var(--nsc-alien-glow)" r="4" />
			<path
				d="M-56 30l-6 4M-48 34l-4 5M66 34l4 6"
				stroke="var(--nsc-alien-spine)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A low angled cover block with rank-chevron stencils. */
export function CoverBlock({ h, w, x }: { h: number; w: number; x: number }) {
	const top = 440 - h;
	const marks = Array.from(
		{ length: Math.floor((w - 20) / 34) },
		(_, index) => {
			const cx = x + 22 + index * 34;
			const cy = top + Math.round(h * 0.55);
			return `M${cx} ${cy - 10}l12 10-12 10h-9l12-10-12-10z`;
		}
	).join("");
	return (
		<g>
			<path
				d={`M${x} 440V${top + 12}l14-12h${w - 28}l14 12V440z`}
				fill="var(--nsc-cover)"
			/>
			<path
				d={`M${x} ${top + 12}l14-12h${w - 28}l14 12z`}
				fill="var(--nsc-cover-light)"
			/>
			<path d={marks} fill="var(--nsc-red)" />
		</g>
	);
}
