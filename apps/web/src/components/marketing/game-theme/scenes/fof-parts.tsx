/**
 * The main street of the Fistful of Frags scene: a two-storey hotel, a general
 * store under a striped awning, the saloon with its balcony and batwing doors,
 * and the brick bank with barred windows. Colours are `--fof-*` variables.
 */

/** Vertical boards across a false front. */
function boards(x: number, top: number, width: number) {
	return Array.from(
		{ length: Math.floor(width / 12) },
		(_, index) => `M${x + 6 + index * 12} ${top}V352`
	).join("");
}

/** Balusters of a balcony rail. */
function balusters(x: number, width: number, y: number) {
	return Array.from(
		{ length: Math.floor(width / 10) + 1 },
		(_, index) => `M${x + index * 10} ${y}v16`
	).join("");
}

const HOTEL_WINDOWS =
	"M128 226h26v28h-26zM178 226h26v28h-26zM228 226h26v28h-26zM278 226h26v28h-26zM128 290h26v28h-26zM278 290h26v28h-26z";
const STORE_WINDOWS = "M356 324h70v28h-70zM474 324h70v28h-70z";
const SALOON_WINDOWS =
	"M614 222h36v34h-36zM692 222h36v34h-36zM770 222h36v34h-36zM610 296h52v40h-52zM758 296h52v40h-52z";
const BANK_BARS =
	"M876 240v40M886 240v40M896 240v40M964 240v40M974 240v40M984 240v40";
const SCALLOPS = Array.from(
	{ length: 14 },
	(_, index) => `M${332 + index * 16} 316a8 8 0 0 0 16 0z`
).join("");
const STRIPES = Array.from({ length: 7 }, (_, index) => {
	const x = 344 + index * 32;
	return `M${x} 294h16l-2 22h-16z`;
}).join("");

function Hotel() {
	return (
		<g>
			<path
				d="M100 352V214h20v-10h190v10h20v138z"
				fill="var(--fof-paint-c)"
			/>
			<path
				d={boards(100, 214, 230)}
				opacity="0.5"
				stroke="var(--fof-wood-dark)"
				strokeWidth="1.5"
			/>
			<path d="M96 214h238v6H96z" fill="var(--fof-trim)" />
			<path d={HOTEL_WINDOWS} fill="var(--fof-window)" />
			<path d="M200 316h32v36h-32z" fill="var(--fof-wood-dark)" />
			<path d="M92 268h246v8H92z" fill="var(--fof-wood-dark)" />
			<path
				d={balusters(96, 240, 252)}
				stroke="var(--fof-wood-dark)"
				strokeWidth="2.5"
			/>
			<path d="M94 250h242v4H94z" fill="var(--fof-wood-dark)" />
			<path
				d="M100 276v76M216 276v76M330 276v76"
				stroke="var(--fof-wood-dark)"
				strokeWidth="5"
			/>
			{/* Notices pinned up by the door: blank sheets, curling. */}
			<path
				d="M244 300h18v22h-18zM266 304h16v20h-16zM250 326h16v18h-16z"
				fill="var(--fof-sign)"
			/>
		</g>
	);
}

function Store() {
	return (
		<g>
			<path
				d="M340 352V244h30v-12h160v12h30v108z"
				fill="var(--fof-paint-d)"
			/>
			<path
				d={boards(340, 244, 220)}
				opacity="0.5"
				stroke="var(--fof-wood-dark)"
				strokeWidth="1.5"
			/>
			<path d="M384 248h132v24H384z" fill="var(--fof-sign)" />
			<path d="M330 316l12-22h196l12 22z" fill="var(--fof-awning-a)" />
			<path d={STRIPES} fill="var(--fof-awning-b)" />
			<path d={SCALLOPS} fill="var(--fof-awning-b)" />
			<path d={STORE_WINDOWS} fill="var(--fof-window)" />
			<path d="M436 352v-34h28v34z" fill="var(--fof-wood-dark)" />
		</g>
	);
}

function Saloon() {
	return (
		<g>
			<path
				d="M590 352V196h20v-14h40v-10h120v10h40v14h20v156z"
				fill="var(--fof-paint-a)"
			/>
			<path
				d={boards(590, 196, 240)}
				opacity="0.45"
				stroke="var(--fof-wood-dark)"
				strokeWidth="1.5"
			/>
			<path d="M606 182h208v6H606zM646 172h128v5H646z" fill="var(--fof-trim)" />
			<path d="M640 186h140v26H640z" fill="var(--fof-sign)" />
			<path
				d="M646 192h128v14H646z"
				fill="none"
				stroke="var(--fof-wood-dark)"
				strokeWidth="2"
			/>
			<path d="M596 290h228" stroke="var(--fof-trim)" strokeWidth="3" />
			<path d={SALOON_WINDOWS} fill="var(--fof-window)" />

			{/* The balcony, its rail and posts. */}
			<path d="M580 268h260v8H580z" fill="var(--fof-wood-dark)" />
			<path
				d={balusters(584, 252, 252)}
				stroke="var(--fof-wood-dark)"
				strokeWidth="2.5"
			/>
			<path d="M582 250h256v4H582z" fill="var(--fof-wood-dark)" />
			<path
				d="M586 276v76M676 276v76M744 276v76M834 276v76"
				stroke="var(--fof-wood-dark)"
				strokeWidth="5"
			/>

			{/* The batwing doors, the lamplight under them. */}
			<path d="M688 352v-56h44v56z" fill="var(--fof-window)" />
			<path
				d="M690 342v-26q10-6 19 0v26zM711 342v-26q9-6 19 0v26z"
				fill="var(--fof-wood-light)"
			/>
			<path
				d="M694 322v16M700 322v16M705 322v16M715 322v16M721 322v16M726 322v16"
				stroke="var(--fof-wood-dark)"
				strokeWidth="1.5"
			/>
		</g>
	);
}

function Bank() {
	return (
		<g>
			<path d="M850 352V214h160v138z" fill="var(--fof-paint-b)" />
			<path
				d="M850 232h160M850 252h160M850 272h160M850 292h160M850 312h160M850 332h160"
				opacity="0.4"
				stroke="var(--fof-wood-dark)"
				strokeWidth="2"
			/>
			<path d="M842 214l88-24 88 24z" fill="var(--fof-trim)" />
			<path d="M844 214h172v8H844z" fill="var(--fof-wood-dark)" />
			<path
				d="M866 240h40v40h-40zM954 240h40v40h-40z"
				fill="var(--fof-window)"
			/>
			<path d={BANK_BARS} stroke="var(--fof-iron)" strokeWidth="3" />
			<path d="M910 352v-50a20 20 0 0 1 40 0v50z" fill="var(--fof-wood-dark)" />
			<path d="M914 352v-48a16 16 0 0 1 32 0v48z" fill="var(--fof-iron)" />
			<path d="M930 312v40" stroke="var(--fof-wood-dark)" strokeWidth="2" />
			<path d="M856 342h148v10H856z" fill="var(--fof-trim)" />
		</g>
	);
}

/** The four buildings along the boardwalk. */
export function MainStreet() {
	return (
		<g>
			<Hotel />
			<Store />
			<Saloon />
			<Bank />
		</g>
	);
}
