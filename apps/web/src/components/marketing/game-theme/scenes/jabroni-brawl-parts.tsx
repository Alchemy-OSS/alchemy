/**
 * The giant toys of the Jabroni Brawl: Episode 3 scene: a rubber duck, a
 * traffic cone, a melon and a wooden crate, and the cardboard box the sneak
 * hides in. Colours are `--jb-*` variables.
 */

/** A comic burst: a jagged star of alternating long and short points. */
export function burst(cx: number, cy: number, outer: number, inner: number) {
	const points = Array.from({ length: 22 }, (_, index) => {
		const angle = (index * Math.PI) / 11;
		const radius = index % 2 ? inner : outer - (index % 4) * 6;
		const x = Math.round(cx + Math.cos(angle) * radius);
		const y = Math.round(cy + Math.sin(angle) * radius * 0.86);
		return `${x} ${y}`;
	});
	return `M${points.join("L")}z`;
}

const DUCK_BODY =
	"M690 396q-46-4-50-46-2-30 22-44l-14-30q30 12 56 8 40-8 74-4 28-42 70-34 46 10 44 58-2 30-26 46 30 20 20 46-12 34-72 40z";
const DUCK_HEAD =
	"M822 252q-6-46 30-60 44-14 66 20 14 26-2 52-18 26-56 24-34-4-38-36z";

/** The giant rubber duck in the middle of the arena. */
export function Duck() {
	return (
		<g>
			<ellipse cx="800" cy="400" fill="var(--jb-shadow)" rx="170" ry="16" />
			<path d={DUCK_BODY} fill="var(--jb-duck)" />
			<path
				d="M680 330q40 40 110 30 30-4 44-20-10 44-70 50-60 4-84-60z"
				fill="var(--jb-duck-shade)"
			/>
			<path d="M716 304q36-20 74 0-30 24-74 0z" fill="var(--jb-duck-shade)" />
			<path d={DUCK_HEAD} fill="var(--jb-duck)" />
			<path
				d="M906 244q28-6 44 4-6 14-44 16 18-8 0-20z"
				fill="var(--jb-duck-beak)"
			/>
			<circle cx="886" cy="226" fill="var(--jb-duck-eye)" r="8" />
			<circle cx="889" cy="223" fill="var(--jb-duck-shine)" r="3" />
		</g>
	);
}

/** A traffic cone as tall as a house, leaning a little. */
export function Cone() {
	return (
		<g transform="rotate(6 1240 380)">
			<path d="M1172 386h136v-14h-136z" fill="var(--jb-cone-base)" />
			<path d="M1184 372l40-176h32l40 176z" fill="var(--jb-cone)" />
			<path
				d="M1210 260h60l8 34h-76zM1198 316h84l7 30h-98z"
				fill="var(--jb-cone-stripe)"
			/>
			<path d="M1224 196h32l-2-8h-28z" fill="var(--jb-cone-base)" />
		</g>
	);
}

const RIND =
	"M1352 330q20-26 40 0M1396 300q24-40 50 0M1452 296q22-36 46 4M1470 352q20-20 40 2";

/** A giant melon, a slice cut out of it. */
export function Melon() {
	return (
		<g>
			<ellipse cx="1430" cy="392" fill="var(--jb-shadow)" rx="110" ry="12" />
			<ellipse cx="1430" cy="330" fill="var(--jb-melon)" rx="104" ry="66" />
			<path
				d={RIND}
				fill="none"
				stroke="var(--jb-melon-dark)"
				strokeLinecap="round"
				strokeWidth="10"
			/>
			<path d="M1380 392l46-60 60 60z" fill="var(--jb-melon-flesh)" />
			<path d="M1380 392l46-60 6 8-40 52z" fill="var(--jb-melon-rind)" />
			<g fill="var(--jb-melon-seed)">
				<ellipse cx="1430" cy="364" rx="3" ry="5" />
				<ellipse cx="1448" cy="378" rx="3" ry="5" />
				<ellipse cx="1418" cy="382" rx="3" ry="5" />
			</g>
		</g>
	);
}

/** A big wooden crate, braced corner to corner. */
export function Crate() {
	return (
		<g>
			<path d="M160 380V250h150v130z" fill="var(--jb-crate)" />
			<path d="M310 380V250l40-24v124z" fill="var(--jb-crate-dark)" />
			<path d="M160 250l40-24h150l-40 24z" fill="var(--jb-crate-light)" />
			<path
				d="M160 250h150v14H160zM160 366h150v14H160zM160 250h14v130h-14zM296 250h14v130h-14z"
				fill="var(--jb-crate-dark)"
			/>
			<path d="M174 264l122 102-12 0-110-92z" fill="var(--jb-crate-dark)" />
		</g>
	);
}

/** The cardboard box, a pair of eyes in the handle slot. */
export function Box() {
	return (
		<g>
			<path d="M556 396l4-62h88l4 62z" fill="var(--jb-box)" />
			<path
				d="M560 334l-14-14 44 4zM648 334l14-16-44 6z"
				fill="var(--jb-box-dark)"
			/>
			<path d="M560 334h88v8h-88z" fill="var(--jb-box-dark)" />
			<rect
				fill="var(--jb-box-slot)"
				height="12"
				rx="6"
				width="40"
				x="584"
				y="354"
			/>
			<circle cx="596" cy="360" fill="var(--jb-duck-eye)" r="3" />
			<circle cx="610" cy="360" fill="var(--jb-duck-eye)" r="3" />
		</g>
	);
}
