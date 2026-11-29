/**
 * The backdrop of the Team Fortress 2 page: an original flat illustration in
 * the manner of a 1960s poster. A red farm on the left, a blue plant on the
 * right, a control point and a cart on rails between them, under a low sun.
 * Colours are CSS variables (`--tf-*` in game-theme.css) for day and dusk.
 */

const HORIZON = 340;
const CENTRE = 800;

/** Sunbeams: every other wedge of a fan around the sun. */
const RAYS = Array.from({ length: 9 }, (_, index) => {
	const from = (Math.PI * (index * 2)) / 17;
	const to = (Math.PI * (index * 2 + 1)) / 17;
	const point = (angle: number) =>
		`${Math.round(CENTRE - Math.cos(angle) * 1400)},${Math.round(HORIZON - Math.sin(angle) * 1400)}`;
	return `${CENTRE},${HORIZON} ${point(from)} ${point(to)}`;
});

const FENCE_POSTS = Array.from({ length: 6 }, (_, index) => 22 + index * 26);
const PLANKS = Array.from({ length: 10 }, (_, index) => 260 + index * 20);
const TIES = Array.from({ length: 58 }, (_, index) => index * 28);
const DOOR_LINES = Array.from({ length: 5 }, (_, index) => 288 + index * 11);

export function BadlandsScene() {
	return (
		<svg
			aria-hidden
			className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
			preserveAspectRatio="xMidYMax slice"
			viewBox="0 0 1600 440"
		>
			<defs>
				<radialGradient
					cx={CENTRE}
					cy={HORIZON}
					gradientUnits="userSpaceOnUse"
					id="tf-fade"
					r="760"
				>
					<stop offset="0.12" stopColor="#fff" />
					<stop offset="1" stopColor="#fff" stopOpacity="0" />
				</radialGradient>
				<mask id="tf-rays">
					<rect fill="url(#tf-fade)" height="440" width="1600" />
				</mask>
			</defs>

			<g fill="var(--tf-ray)" mask="url(#tf-rays)">
				{RAYS.map((points) => (
					<polygon key={points} points={points} />
				))}
			</g>
			<circle cx={CENTRE} cy={HORIZON} fill="var(--tf-sun-halo)" r="168" />
			<circle cx={CENTRE} cy={HORIZON} fill="var(--tf-sun)" r="118" />

			{/* Flat-topped hills on the horizon. */}
			<g fill="var(--tf-mesa-far)">
				<path d="M0 340V262h44l14-24h126l18 28h72l12 20h62l20 54z" />
				<path d="M548 340l22-64h64l14-28h66l20 44h38l18 48z" />
				<path d="M930 340l16-40h58l10-22h84l18 34h44l14 28z" />
				<path d="M1196 340l18-66h92l14-32h112l22 48h82l16 50z" />
				<path d="M1520 340v-96h80v96z" />
			</g>
			<g fill="var(--tf-mesa-near)">
				<path d="M0 340v-34h176l36 34z" />
				<path d="M600 340l30-24h110l30 24z" />
				<path d="M880 340l24-20h150l34 20z" />
				<path d="M1380 340l34-40h186v40z" />
			</g>

			{/* The red side: a silo, a barn and a water tower. */}
			<g>
				<path d="M150 204a30 30 0 0 1 60 0z" fill="var(--tf-metal-dark)" />
				<rect fill="var(--tf-metal)" height="136" width="60" x="150" y="204" />
				<rect fill="var(--tf-red)" height="14" width="60" x="150" y="246" />
				<path
					d="M150 228h60M150 284h60M150 312h60"
					stroke="var(--tf-metal-dark)"
					strokeWidth="2"
				/>
				<rect
					fill="var(--tf-metal-dark)"
					height="136"
					width="10"
					x="200"
					y="204"
				/>

				<rect fill="var(--tf-red)" height="104" width="220" x="240" y="236" />
				<path
					d={PLANKS.map((x) => `M${x} 240v100`).join("")}
					opacity="0.55"
					stroke="var(--tf-red-dark)"
					strokeWidth="2"
				/>
				<path
					d="M226 242l38-54 40-30h92l40 30 38 54z"
					fill="var(--tf-red-dark)"
				/>
				<path
					d="M264 188l40-30h92l40 30"
					fill="none"
					stroke="var(--tf-red)"
					strokeWidth="3"
				/>
				<rect
					fill="var(--tf-wood-dark)"
					height="38"
					width="36"
					x="332"
					y="180"
				/>
				<path
					d="M332 180h36v38h-36zM332 180l36 38M368 180l-36 38"
					fill="none"
					stroke="var(--tf-cream)"
					strokeWidth="3"
				/>
				<rect
					fill="var(--tf-red-dark)"
					height="72"
					width="92"
					x="304"
					y="268"
				/>
				<path
					d="M304 268h92v72h-92zM304 268l92 72M396 268l-92 72M350 268v72"
					fill="none"
					stroke="var(--tf-cream)"
					strokeWidth="4"
				/>
				<rect fill="var(--tf-cream)" height="18" width="18" x="262" y="262" />
				<rect fill="var(--tf-cream)" height="18" width="18" x="420" y="262" />

				<path
					d="M526 340l10-88M584 340l-10-88M528 318l54-34M582 318l-54-34M532 284h46"
					fill="none"
					stroke="var(--tf-wood-dark)"
					strokeWidth="4"
				/>
				<rect
					fill="var(--tf-wood)"
					height="62"
					rx="4"
					width="84"
					x="513"
					y="194"
				/>
				<rect fill="var(--tf-red)" height="12" width="84" x="513" y="218" />
				<path
					d="M513 208h84M513 244h84"
					stroke="var(--tf-wood-dark)"
					strokeWidth="2"
				/>
				<path d="M505 196l50-32 50 32z" fill="var(--tf-wood-dark)" />

				<path
					d={`M10 322h150M10 332h150${FENCE_POSTS.map((x) => `M${x} 314v26`).join("")}`}
					fill="none"
					stroke="var(--tf-wood-dark)"
					strokeWidth="4"
				/>
				<rect
					fill="var(--tf-hay)"
					height="22"
					rx="4"
					width="36"
					x="470"
					y="318"
				/>
				<rect
					fill="var(--tf-hay)"
					height="20"
					rx="4"
					width="32"
					x="484"
					y="298"
				/>
				<path
					d="M480 318v22M496 318v22M494 298v20M506 298v20"
					stroke="var(--tf-wood-dark)"
					strokeWidth="2"
				/>
			</g>

			{/* The blue side: a concrete plant with a tank, a dish and a chimney. */}
			<g>
				<g className="game-drift" fill="var(--tf-smoke)">
					<circle cx="1466" cy="92" r="16" />
					<circle cx="1490" cy="68" r="22" />
					<circle cx="1524" cy="44" r="28" />
				</g>
				<path d="M1438 340l8-236h26l8 236z" fill="var(--tf-metal)" />
				<path
					d="M1445 134h28v16h-29zM1443 180h32l1 16h-34z"
					fill="var(--tf-blu)"
				/>
				<rect
					fill="var(--tf-metal-dark)"
					height="8"
					width="34"
					x="1442"
					y="98"
				/>

				<rect
					fill="var(--tf-blu-light)"
					height="62"
					width="84"
					x="1040"
					y="278"
				/>
				<rect
					fill="var(--tf-blu-dark)"
					height="8"
					width="92"
					x="1036"
					y="272"
				/>
				<rect
					fill="var(--tf-blu-dark)"
					height="30"
					width="22"
					x="1058"
					y="310"
				/>

				<rect fill="var(--tf-blu)" height="118" width="284" x="1120" y="222" />
				<rect
					fill="var(--tf-blu-dark)"
					height="14"
					width="300"
					x="1112"
					y="210"
				/>
				<path
					d="M1120 262h284"
					opacity="0.6"
					stroke="var(--tf-blu-dark)"
					strokeWidth="2"
				/>
				<rect
					fill="var(--tf-blu-dark)"
					height="62"
					width="98"
					x="1146"
					y="278"
				/>
				<path
					d={DOOR_LINES.map((y) => `M1146 ${y}h98`).join("")}
					opacity="0.7"
					stroke="var(--tf-blu)"
					strokeWidth="2"
				/>
				<path d="M1146 270h98v8h-98z" fill="var(--tf-sun)" />
				<g fill="var(--tf-cream)">
					<rect height="18" width="34" x="1270" y="234" />
					<rect height="18" width="34" x="1312" y="234" />
					<rect height="18" width="34" x="1354" y="234" />
					<rect height="26" width="34" x="1290" y="290" />
					<rect height="26" width="34" x="1340" y="290" />
				</g>
				<rect
					fill="var(--tf-metal)"
					height="30"
					rx="15"
					width="72"
					x="1144"
					y="180"
				/>
				<path
					d="M1160 180v30M1200 180v30"
					stroke="var(--tf-metal-dark)"
					strokeWidth="2"
				/>
				<path d="M1340 210v-22" stroke="var(--tf-metal-dark)" strokeWidth="4" />
				<path d="M1312 172a30 30 0 0 0 52 22z" fill="var(--tf-metal)" />
				<path
					d="M1124 300h-40v-18"
					fill="none"
					stroke="var(--tf-metal)"
					strokeWidth="6"
				/>
				<path
					d="M1500 340v-30M1540 340v-30M1580 340v-30M1490 312h110M1490 326h110"
					fill="none"
					stroke="var(--tf-metal-dark)"
					strokeWidth="3"
				/>
			</g>

			{/* Ground, rails and the cart. */}
			<rect fill="var(--tf-ground)" height="100" width="1600" y={HORIZON} />
			<rect fill="var(--tf-ground-dark)" height="46" width="1600" y="394" />
			<path
				d="M0 394l60-8 90 6 120-10 100 8 150-6 130 8 110-10 140 6 120-6 150 8 130-8 160 6 140-4v10z"
				fill="var(--tf-ground-dark)"
			/>
			<g fill="var(--tf-wood-dark)">
				{TIES.map((x) => (
					<rect height="5" key={x} width="14" x={x} y="379" />
				))}
			</g>
			<rect fill="var(--tf-metal-dark)" height="4" width="1600" y="375" />

			{/* The control point. */}
			<ellipse
				cx={CENTRE}
				cy="359"
				fill="var(--tf-metal-dark)"
				rx="96"
				ry="13"
			/>
			<ellipse cx={CENTRE} cy="353" fill="var(--tf-metal)" rx="96" ry="13" />
			<path
				d="M736 353a64 8 0 0 1 64-8v16a64 8 0 0 1-64-8z"
				fill="var(--tf-red)"
			/>
			<path
				d="M864 353a64 8 0 0 0-64-8v16a64 8 0 0 0 64-8z"
				fill="var(--tf-blu)"
			/>
			<rect fill="var(--tf-metal-dark)" height="60" width="6" x="797" y="290" />
			<circle
				className="game-pulse"
				cx={CENTRE}
				cy="284"
				fill="var(--tf-sun)"
				r="10"
			/>
			<circle cx={CENTRE} cy="284" fill="var(--tf-cream)" r="4" />

			<g>
				<path d="M598 334h96l-10 28h-76z" fill="var(--tf-metal)" />
				<rect
					fill="var(--tf-metal-dark)"
					height="7"
					rx="2"
					width="104"
					x="594"
					y="328"
				/>
				<path d="M616 328a30 22 0 0 1 60 0z" fill="var(--tf-hay)" />
				<circle cx="622" cy="367" fill="var(--tf-ink)" r="9" />
				<circle cx="670" cy="367" fill="var(--tf-ink)" r="9" />
				<circle cx="622" cy="367" fill="var(--tf-metal)" r="3" />
				<circle cx="670" cy="367" fill="var(--tf-metal)" r="3" />
			</g>

			{/* Cacti and rocks up front. */}
			<g fill="var(--tf-ink)">
				<path d="M70 440V372a9 9 0 0 1 18 0v20h8v-14a7 7 0 0 1 14 0v22a8 8 0 0 1-8 8H88v32zM70 414H58a8 8 0 0 1-8-8v-18a7 7 0 0 1 14 0v12h6z" />
				<path d="M1508 440v-58a9 9 0 0 1 18 0v16h8v-10a7 7 0 0 1 14 0v18a8 8 0 0 1-8 8h-14v26z" />
				<path d="M210 440l14-22 30-8 26 12 12 18zM1260 440l10-16 34-10 30 10 16 16z" />
			</g>
		</svg>
	);
}
