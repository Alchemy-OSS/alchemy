/**
 * Parts of the Neverwinter Nights scene: the castle on its rise, the
 * stone bridge over the warm river, timber-framed houses under snow, snowy
 * pines and lanterns. Colours are `--nwn-*` variables.
 */

const TOWERS: [number, number, number][] = [
	[912, 176, 30],
	[964, 136, 40],
	[1030, 160, 32],
	[1084, 196, 26],
];

/** The castle: curtain wall, four round towers with cone roofs, pennants. */
export function Castle() {
	let windows = "";
	for (const [x, top, w] of TOWERS) {
		windows += `M${x + w / 2 - 3} ${top + 22}h6v10h-6zM${x + w / 2 - 3} ${top + 52}h6v10h-6z`;
	}
	return (
		<g>
			<path d="M880 300q120-70 260 0z" fill="var(--nwn-rock)" />
			<path d="M900 290v-56h200v56z" fill="var(--nwn-stone)" />
			{TOWERS.map(([x, top, w]) => (
				<g key={x}>
					<path d={`M${x} 292V${top}h${w}V292z`} fill="var(--nwn-stone)" />
					<path
						d={`M${x + w * 0.6} 292V${top}h${w * 0.4}V292z`}
						fill="var(--nwn-stone-dark)"
					/>
					<path
						d={`M${x - 5} ${top}l${w / 2 + 5} ${-w * 1.3}l${w / 2 + 5} ${w * 1.3}z`}
						fill="var(--nwn-roof)"
					/>
					<path
						d={`M${x + w / 2} ${top - w * 1.3}v-16l14 5-14 5`}
						fill="var(--primary)"
						stroke="var(--nwn-timber)"
						strokeWidth="2"
					/>
				</g>
			))}
			<path d={windows} fill="var(--nwn-window)" />
			<path d="M984 290v-24q16-18 32 0v24z" fill="var(--nwn-timber)" />
		</g>
	);
}

/** A timber-framed house with a steep roof carrying snow. */
export function House({ w, x, y }: { w: number; x: number; y: number }) {
	const h = Math.round(w * 0.7);
	const top = y - h;
	return (
		<g>
			<path d={`M${x} ${y}V${top}h${w}V${y}z`} fill="var(--nwn-plaster)" />
			<path
				d={`M${x} ${top + h / 2}h${w}M${x + w / 3} ${top}v${h}M${x + (w * 2) / 3} ${top}v${h}M${x} ${top}l${w / 3} ${h / 2}`}
				stroke="var(--nwn-timber)"
				strokeWidth="3"
			/>
			<path
				d={`M${x - 6} ${top}l${w / 2 + 6} ${-w * 0.7}l${w / 2 + 6} ${w * 0.7}z`}
				fill="var(--nwn-roof)"
			/>
			<path
				d={`M${x - 6} ${top}l${w / 2 + 6} ${-w * 0.7}l${w / 2 + 6} ${w * 0.7}h-8l${-w / 2 + 2} ${-w * 0.56}l${-w / 2 + 2} ${w * 0.56}z`}
				fill="var(--nwn-snow)"
			/>
			<path
				d={`M${x + 6} ${top + 6}h${w / 3 - 12}v${h / 2 - 12}h${-w / 3 + 12}zM${x + (w * 2) / 3 + 6} ${top + h / 2 + 6}h${w / 3 - 12}v${h / 2 - 12}h${-w / 3 + 12}z`}
				fill="var(--nwn-window)"
			/>
		</g>
	);
}

/** A snow-laden pine. */
export function Pine({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x} ${y - 90 * s}l${26 * s} ${44 * s}h${-10 * s}l${22 * s} ${40 * s}h${-76 * s}l${22 * s} ${-40 * s}h${-10 * s}z`}
				fill="var(--nwn-pine)"
			/>
			<path
				d={`M${x} ${y - 90 * s}l${12 * s} ${20 * s}l${-6 * s} ${4 * s}l${-6 * s} ${-6 * s}l${-6 * s} ${6 * s}l${-6 * s} ${-4 * s}z`}
				fill="var(--nwn-snow)"
			/>
			<path
				d={`M${x - 4 * s} ${y - 6 * s}h${8 * s}v${6 * s}h${-8 * s}z`}
				fill="var(--nwn-timber)"
			/>
		</g>
	);
}

/** The stone bridge over the river: three arches, parapet, four lanterns. */
export function Bridge() {
	const lanterns = [600, 730, 870, 1000];
	return (
		<g>
			<path
				d="M560 404v-52h480v52h-60v-8q-50-36-100 0v8h-20v-8q-60-40-120 0v8h-20v-8q-50-36-100 0v8z"
				fill="var(--nwn-stone)"
			/>
			<path d="M552 352h496v-10H552z" fill="var(--nwn-stone-dark)" />
			<path d="M552 342h496v-4H552z" fill="var(--nwn-snow)" />
			{lanterns.map((x) => (
				<g key={x}>
					<circle cx={x} cy="314" fill="var(--nwn-lantern-glow)" r="22" />
					<path d={`M${x - 2} 340v-22h4v22z`} fill="var(--nwn-timber)" />
					<path d={`M${x - 6} 318v-12h12v12z`} fill="var(--nwn-lantern)" />
				</g>
			))}
		</g>
	);
}
