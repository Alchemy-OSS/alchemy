/**
 * Pieces of the floating arena of the Quake Live page: rock isles with a
 * stone deck, a gothic arch, hanging banners, braziers and a jump pad.
 * Colours are CSS variables (`--ql-*` in themes/quake-live.css).
 */

/** A floating isle: a dressed stone deck over a jagged rock underside. */
export function Isle({
	depth,
	w,
	x,
	y,
}: {
	depth: number;
	w: number;
	x: number;
	y: number;
}) {
	const base = y + 16;
	const under = `M${x + 6} ${base}h${w - 12}l${-w * 0.12} ${depth * 0.42}l${-w * 0.16} ${depth * 0.22}l${-w * 0.14} ${depth * 0.36}l${-w * 0.12} ${-depth * 0.4}l${-w * 0.14} ${depth * 0.12}l${-w * 0.12} ${-depth * 0.46}z`;
	const shade = `M${x + w * 0.56} ${base}h${w * 0.44 - 6}l${-w * 0.12} ${depth * 0.42}l${-w * 0.16} ${depth * 0.22}l${-w * 0.08} ${depth * 0.2}z`;
	const joints = Array.from(
		{ length: Math.floor(w / 46) },
		(_, index) => `M${x + 30 + index * 46} ${y + 5}v11`
	).join("");
	return (
		<g>
			<path d={under} fill="var(--ql-rock)" />
			<path d={shade} fill="var(--ql-rock-dark)" />
			<path d={`M${x} ${y}h${w}v16H${x}z`} fill="var(--ql-stone)" />
			<path d={`M${x} ${y}h${w}v5H${x}z`} fill="var(--ql-stone-light)" />
			<path d={joints} stroke="var(--ql-stone-dark)" strokeWidth="2" />
			<path
				d={`M${x + 10} ${base + 4}h${w - 20}`}
				stroke="var(--ql-trim)"
				strokeDasharray="10 14"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A pointed gothic arch of dressed stone, its opening left open to the void. */
export function Arch({ base, x }: { base: number; x: number }) {
	const outer = `M${x} ${base}V${base - 148}Q${x} ${base - 208} ${x + 120} ${base - 248}Q${x + 240} ${base - 208} ${x + 240} ${base - 148}V${base}z`;
	const inner = `M${x + 46} ${base}V${base - 136}Q${x + 46} ${base - 180} ${x + 120} ${base - 208}Q${x + 194} ${base - 180} ${x + 194} ${base - 136}V${base}z`;
	const courses = [0, 1, 2, 3, 4]
		.map(
			(row) =>
				`M${x} ${base - 28 - row * 26}h46M${x + 194} ${base - 28 - row * 26}h46`
		)
		.join("");
	return (
		<g>
			<path d={`${outer}${inner}`} fill="var(--ql-stone)" fillRule="evenodd" />
			<path
				d={`M${x + 194} ${base}V${base - 136}Q${x + 194} ${base - 180} ${x + 120} ${base - 208}l0-40Q${x + 240} ${base - 208} ${x + 240} ${base - 148}V${base}z`}
				fill="var(--ql-stone-dark)"
			/>
			<path d={courses} stroke="var(--ql-stone-dark)" strokeWidth="3" />
			<path
				d={`M${x + 108} ${base - 250}h24l-4 34h-16z`}
				fill="var(--ql-stone-light)"
			/>
			<path
				d={`M${x + 58} ${base}V${base - 132}Q${x + 58} ${base - 172} ${x + 120} ${base - 196}Q${x + 182} ${base - 172} ${x + 182} ${base - 132}V${base}`}
				fill="none"
				stroke="var(--ql-rune)"
				strokeWidth="4"
			/>
			<path
				d={`M${x - 10} ${base - 150}h66v12h-66zM${x + 184} ${base - 150}h66v12h-66z`}
				fill="var(--ql-stone-light)"
			/>
		</g>
	);
}

/** A long banner with a notched tail, hung from a bar. */
export function Banner({ h, x, y }: { h: number; x: number; y: number }) {
	return (
		<g>
			<path d={`M${x - 6} ${y}h44v6h-44z`} fill="var(--ql-metal)" />
			<path
				d={`M${x} ${y + 6}h32v${h}l-16-14-16 14z`}
				fill="var(--ql-banner)"
			/>
			<path
				d={`M${x + 22} ${y + 6}h10v${h}l-10-8z`}
				fill="var(--ql-banner-dark)"
			/>
			<path
				d={`M${x + 16} ${y + 26}l10 14-10 14-10-14zM${x + 6} ${y + 70}h20v5h-20z`}
				fill="var(--ql-banner-mark)"
			/>
		</g>
	);
}

/** An iron brazier on a short post, burning. */
export function Brazier({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-44" fill="var(--ql-fire-halo)" r="34" />
			<path d="M-4 0v-30h8V0zM-12 0h24v-6h-24z" fill="var(--ql-metal-dark)" />
			<path d="M-16-30h32l-6 10h-20z" fill="var(--ql-metal)" />
			<path
				d="M-12-30q-2-14 8-22 0 10 6 12 2-10 8-14 6 12-2 24z"
				fill="var(--ql-fire)"
			/>
			<path d="M-4-30q0-8 6-12 2 6 4 12z" fill="var(--ql-fire-core)" />
		</g>
	);
}

/** A round jump pad set into the deck, lit, its lift shown by chevrons. */
export function JumpPad({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--ql-pad-halo)"
				height="126"
				rx="30"
				width="60"
				x="-30"
				y="-134"
			/>
			<path d="M-44 0l8-10h72l8 10z" fill="var(--ql-metal-dark)" />
			<ellipse cy="-10" fill="var(--ql-metal)" rx="38" ry="8" />
			<ellipse cy="-11" fill="var(--ql-pad)" rx="28" ry="5" />
			<path
				className="game-pulse"
				d="M-18-40l18-12 18 12v8l-18-12-18 12zM-18-76l18-12 18 12v8l-18-12-18 12zM-18-112l18-12 18 12v8l-18-12-18 12z"
				fill="var(--ql-pad)"
			/>
		</g>
	);
}

/** A pedestal with a floating, glowing orb on it. */
export function Pedestal({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-46" fill="var(--ql-orb-halo)" r="26" />
			<path
				d="M-18 0l4-10h28l4 10zM-10-10v-14h20v14z"
				fill="var(--ql-stone-dark)"
			/>
			<path d="M-14-24h28v-4h-28z" fill="var(--ql-stone-light)" />
			<g className="game-drift">
				<circle cy="-46" fill="var(--ql-orb)" r="11" />
				<path d="M-3-52h6v12h-6zM-6-49h12v6h-12z" fill="var(--ql-orb-mark)" />
			</g>
		</g>
	);
}
