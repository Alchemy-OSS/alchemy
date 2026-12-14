/**
 * Parts of the Skyrim Together scene: the great peak, the hold on its rock
 * with the long hall, barrow arches, snowy pines, two tents round a
 * campfire. Colours are `--skyrim-together-*` variables.
 */

const RIDGE_PINES = Array.from({ length: 52 }, (_, index) => {
	const x = index * 31 + ((index * 7) % 13);
	const h = 22 + ((index * 11) % 18);
	return `M${x} 318l9-${h} 9 ${h}z`;
}).join("");

/** The great mountain with its snowfield, and a small monastery high up. */
export function Peak() {
	return (
		<g>
			<path
				d="M440 300l200-150 60 30 160-120 120 90 50-20 260 170z"
				fill="var(--skyrim-together-rock)"
			/>
			<path
				d="M640 150l60 30 160-120 120 90 50-20 30 20-60 0-40 30-40-40-60 30-40-50-60 50-40-10-50 40-40-20z"
				fill="var(--skyrim-together-snow)"
			/>
			<path
				d="M860 60l120 90-40-10-30 30-50-110z"
				fill="var(--skyrim-together-snow-shade)"
			/>
			<path
				d="M1010 180v-14h30v14zM1006 168l19-10 19 10z"
				fill="var(--skyrim-together-stone-dark)"
			/>
			<path d="M1016 170h6v6h-6z" fill="var(--skyrim-together-window)" />
		</g>
	);
}

/** A ridge of pines across the middle distance. */
export function RidgePines() {
	return <path d={RIDGE_PINES} fill="var(--skyrim-together-pine-far)" />;
}

/** The hold on its rock: wall, watchtower, houses and the long hall. */
export function Hold() {
	return (
		<g>
			<path
				d="M520 352q30-70 80-96h360q50 30 80 96z"
				fill="var(--skyrim-together-rock-dark)"
			/>
			<path d="M600 272v-16h340v16z" fill="var(--skyrim-together-stone)" />
			<path
				d="M604 256v-6h10v6zM624 256v-6h10v6zM644 256v-6h10v6zM884 256v-6h10v6zM904 256v-6h10v6zM924 256v-6h10v6z"
				fill="var(--skyrim-together-stone)"
			/>
			{/* A watchtower at the end of the wall. */}
			<path
				d="M586 272v-74h30v74zM580 198h42l-21-22z"
				fill="var(--skyrim-together-stone)"
			/>
			<path d="M596 214h10v12h-10z" fill="var(--skyrim-together-window)" />
			{/* Houses below the hall. */}
			<path
				d="M640 256v-26h40v26zM860 256v-24h44v24zM900 256v-20h30v20z"
				fill="var(--skyrim-together-timber)"
			/>
			<path
				d="M634 232l26-20 26 20zM854 234l28-20 28 20zM896 238l19-14 19 14z"
				fill="var(--skyrim-together-roof)"
			/>
			{/* The long hall: timber walls, steep roof, crossed beams at the gable. */}
			<path d="M700 256v-40h140v40z" fill="var(--skyrim-together-timber)" />
			<path d="M690 218l40-46h80l40 46z" fill="var(--skyrim-together-roof)" />
			<path
				d="M694 214l38-42h76l38 42-6 0-34-36h-72l-34 36z"
				fill="var(--skyrim-together-snow)"
			/>
			<path
				d="M728 176l-14-20M812 176l14-20"
				stroke="var(--skyrim-together-timber-dark)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<path
				d="M756 256v-24q14-12 28 0v24z"
				fill="var(--skyrim-together-timber-dark)"
			/>
			<path
				d="M712 228h12v12h-12zM816 228h12v12h-12zM650 238h8v8h-8zM874 240h8v8h-8z"
				fill="var(--skyrim-together-window)"
			/>
		</g>
	);
}

/** Barrow arches on the hillside: three pointed stone frames and steps. */
export function Barrow() {
	return (
		<g>
			<path
				d="M1150 330q90-50 220-10v20h-220z"
				fill="var(--skyrim-together-rock)"
			/>
			<path
				d="M1190 322v-70l20-24 20 24v70h-10v-62l-10-12-10 12v62zM1250 322v-90l24-30 24 30v90h-10v-82l-14-18-14 18v82zM1316 322v-62l18-22 18 22v62h-10v-54l-8-10-8 10v54z"
				fill="var(--skyrim-together-stone)"
			/>
			<path
				d="M1240 336h70v-6h-70zM1250 330h50v-6h-50z"
				fill="var(--skyrim-together-stone-dark)"
			/>
			<path d="M1268 202l6-8 6 8z" fill="var(--skyrim-together-snow)" />
			{/* A standing stone with a carved ring. */}
			<path
				d="M1430 334l6-58h20l6 58z"
				fill="var(--skyrim-together-stone-dark)"
			/>
			<circle
				cx="1446"
				cy="300"
				fill="none"
				r="7"
				stroke="var(--skyrim-together-rune)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A snow-laden pine for the front. */
export function Pine({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x} ${y - 120 * s}l${30 * s} ${50 * s}h${-12 * s}l${28 * s} ${44 * s}h${-14 * s}l${26 * s} ${26 * s}h${-116 * s}l${26 * s} ${-26 * s}h${-14 * s}l${28 * s} ${-44 * s}h${-12 * s}z`}
				fill="var(--skyrim-together-pine)"
			/>
			<path
				d={`M${x} ${y - 120 * s}l${14 * s} ${24 * s}l${-7 * s} ${4 * s}l${-7 * s} ${-6 * s}l${-7 * s} ${6 * s}l${-7 * s} ${-4 * s}zM${x - 26 * s} ${y - 70 * s}h${18 * s}l${-6 * s} ${5 * s}zM${x + 8 * s} ${y - 26 * s}h${22 * s}l${-8 * s} ${5 * s}z`}
				fill="var(--skyrim-together-snow)"
			/>
		</g>
	);
}

/** Two hide tents round a campfire, with a log seat and the smoke. */
export function Camp() {
	return (
		<g>
			<path
				d="M640 414l40-50 40 50zM870 414l40-50 40 50z"
				fill="var(--skyrim-together-tent)"
			/>
			<path
				d="M680 364l40 50h-24zM910 364l40 50h-24z"
				fill="var(--skyrim-together-tent-shade)"
			/>
			<path
				d="M672 414l8-20 8 20zM902 414l8-20 8 20z"
				fill="var(--skyrim-together-timber-dark)"
			/>
			<path
				d="M676 362l4 4 4-4M906 362l4 4 4-4"
				stroke="var(--skyrim-together-timber-dark)"
				strokeWidth="3"
			/>
			<path d="M752 418h36v-8h-36z" fill="var(--skyrim-together-timber)" />
			<ellipse
				cx="800"
				cy="408"
				fill="var(--skyrim-together-fire-glow)"
				rx="110"
				ry="54"
			/>
			<path
				d="M786 414l28-10M786 404l28 10"
				stroke="var(--skyrim-together-timber-dark)"
				strokeWidth="5"
			/>
			<path
				d="M788 406q-2-20 10-30 0 12 6 14 2-10 8-14 4 18-4 30z"
				fill="var(--skyrim-together-fire)"
			/>
			<path
				d="M794 406q0-10 6-16 2 8 6 8 0 6-2 8z"
				fill="var(--skyrim-together-fire-core)"
			/>
			<g className="game-drift" fill="var(--skyrim-together-smoke)">
				<circle cx="804" cy="362" r="9" />
				<circle cx="812" cy="340" r="12" />
				<circle cx="826" cy="316" r="14" />
				<circle cx="846" cy="294" r="12" />
			</g>
		</g>
	);
}
