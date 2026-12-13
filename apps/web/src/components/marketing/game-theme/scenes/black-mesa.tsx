/**
 * The backdrop of the Black Mesa page: an original flat illustration of a
 * research site built into a New Mexico mesa. Orange rock under a teal sky, a
 * concrete front set into the cliff with a blast door, a dish and a mast on
 * the mesa top, two cooling towers venting steam, and a tram on a rail of
 * concrete pylons crossing a canyon into a tunnel. Colours are CSS variables
 * (`--black-mesa-*` in themes/black-mesa.css): a bright desert day, and a teal
 * night with lit windows.
 */

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = (index * 173 + 89) % 1600;
	const y = 10 + ((index * 59) % 200);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Concrete pylons under the tram rail: x and where the foot stands. */
const PYLONS: [number, number][] = [
	[40, 352],
	[200, 432],
	[320, 432],
	[440, 432],
	[548, 352],
];
const PYLON_PATH = PYLONS.map(
	([x, foot]) => `M${x - 14} 278h28v8h-28zM${x - 5} 286h10V${foot}h-10z`
).join("");

/** A cooling tower: curved sides, narrower at the top. */
function tower(x: number) {
	return `M${x - 52} 352Q${x - 24} 282 ${x - 38} 210H${x + 38}Q${x + 24} 282 ${x + 52} 352z`;
}
function towerShade(x: number) {
	return `M${x} 210H${x + 38}Q${x + 24} 282 ${x + 52} 352H${x}z`;
}
const TOWERS = [1310, 1440];

/** Desert sage on the canyon rim and ledges: x, y and size. */
const SAGE: [number, number, number][] = [
	[96, 352, 12],
	[560, 354, 10],
	[1190, 358, 12],
	[1236, 352, 8],
	[1520, 374, 14],
	[60, 398, 14],
];

export function BlackMesaScene() {
	return (
		<>
			{/* Stars at night, a few high clouds by day. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--black-mesa-star)" />
				<g fill="var(--black-mesa-cloud)">
					<rect height="14" rx="7" width="300" x="900" y="70" />
					<rect height="10" rx="5" width="200" x="1080" y="100" />
					<rect height="10" rx="5" width="180" x="740" y="132" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1480" cy="96" fill="var(--black-mesa-halo)" r="72" />
					<circle cx="1480" cy="96" fill="var(--black-mesa-sun)" r="30" />
				</g>

				{/* Far buttes. */}
				<path
					d="M0 330V276h90l20-26h170l22 26h260l40-10h600l40-46h220l18 46h120v64z"
					fill="var(--black-mesa-far)"
				/>

				{/* The mesa: caprock, strata, and the shaded east face. */}
				<path
					d="M522 352l44-128 24-16 10-58h520l14 44 36 22 60 136z"
					fill="var(--black-mesa-rock)"
				/>
				<path
					d="M1060 150h60l14 44 36 22 60 136h-196l20-60-6-70z"
					fill="var(--black-mesa-rock-dark)"
				/>
				<path d="M600 150h520l4 12H598z" fill="var(--black-mesa-cap)" />
				<path
					d="M600 178h524M592 206h550M538 324h672"
					stroke="var(--black-mesa-rock-light)"
					strokeWidth="4"
				/>

				{/* On the mesa top: a block, a mast and a dish. */}
				<path
					d="M760 150v-18h80v18zM840 150v-12h30v12z"
					fill="var(--black-mesa-concrete)"
				/>
				<path
					d="M720 150V96M708 110h24M712 124h16"
					stroke="var(--black-mesa-mast)"
					strokeWidth="3"
				/>
				<path
					d="M994 150v-26h12v26zM976 150v-8h48v8z"
					fill="var(--black-mesa-dish-dark)"
				/>
				<path
					d="M958 92q10 46 82 34q-50-6-82-34z"
					fill="var(--black-mesa-dish)"
				/>
				<path
					d="M994 118l22-30"
					stroke="var(--black-mesa-dish-dark)"
					strokeWidth="3"
				/>
				<circle cx="1018" cy="86" fill="var(--black-mesa-dish-dark)" r="4" />
				<g className="game-pulse">
					<circle
						cx="720"
						cy="94"
						fill="var(--black-mesa-beacon-halo)"
						r="12"
					/>
					<circle cx="720" cy="94" fill="var(--black-mesa-beacon)" r="4" />
				</g>

				{/* The facility set into the cliff, and the tram tunnel. */}
				<path d="M630 220h460v10H630z" fill="var(--black-mesa-concrete-dark)" />
				<path d="M640 230h440v82H640z" fill="var(--black-mesa-concrete)" />
				<path
					d="M664 242h120v12H664zM940 242h120v12H940zM664 266h28v24h-28zM708 266h28v24h-28zM752 266h28v24h-28z"
					fill="var(--black-mesa-window)"
				/>
				<path
					d="M960 270h100v6H960zM960 284h100v6H960zM960 298h100v6H960z"
					fill="var(--black-mesa-concrete-dark)"
				/>
				<path d="M818 236h104v76H818z" fill="var(--black-mesa-stripe)" />
				<path d="M828 246h84v66h-84z" fill="var(--black-mesa-door)" />
				<path
					d="M870 246v66"
					stroke="var(--black-mesa-stripe-dark)"
					strokeWidth="3"
				/>
				<path d="M578 300v-50q30-36 64 0v50z" fill="var(--black-mesa-portal)" />

				{/* The cooling towers and their steam. */}
				{TOWERS.map((x) => (
					<g key={x}>
						<path d={tower(x)} fill="var(--black-mesa-tower)" />
						<path d={towerShade(x)} fill="var(--black-mesa-tower-dark)" />
						<path
							d={`M${x - 37} 218h74v7h-74z`}
							fill="var(--black-mesa-tower-dark)"
						/>
					</g>
				))}
				<g className="game-drift" fill="var(--black-mesa-steam)">
					<circle cx="1300" cy="192" r="22" />
					<circle cx="1330" cy="176" r="26" />
					<circle cx="1312" cy="154" r="20" />
					<circle cx="1432" cy="190" r="22" />
					<circle cx="1462" cy="172" r="26" />
					<circle cx="1446" cy="148" r="18" />
				</g>

				{/* The desert floor and the canyon the tram crosses. */}
				<path d="M0 440V352h1600v88z" fill="var(--black-mesa-ground)" />
				<path d="M0 352h1600v4H0z" fill="var(--black-mesa-ground-light)" />
				<path
					d="M120 352l36 22 18 46-4 20h300l-6-20 26-42 30-26z"
					fill="var(--black-mesa-gorge)"
				/>
				<path
					d="M120 352l36 22 18 46-4 20h44l-8-24-20-44-30-20z"
					fill="var(--black-mesa-gorge-deep)"
				/>
				<path
					d="M176 426q140-8 288 0v8q-144-6-288 0z"
					fill="var(--black-mesa-river)"
				/>

				{/* The tram rail on its pylons, and the tram. */}
				<path d={PYLON_PATH} fill="var(--black-mesa-pylon)" />
				<path d="M0 270h604v8H0z" fill="var(--black-mesa-rail)" />
				<path
					d="M250 270v-20q0-10 10-10h120q14 0 22 14l6 16z"
					fill="var(--black-mesa-tram)"
				/>
				<path
					d="M264 248h18v10h-18zM292 248h18v10h-18zM320 248h18v10h-18zM348 248h18v10h-18zM384 246l12 12h-12z"
					fill="var(--black-mesa-tram-window)"
				/>
				<path d="M250 262h158v4H250z" fill="var(--black-mesa-tram-stripe)" />

				{/* Sage and the near rock ledges. */}
				<g fill="var(--black-mesa-sage)">
					{SAGE.map(([x, y, r]) => (
						<ellipse cx={x} cy={y} key={x} rx={r} ry={r * 0.6} />
					))}
				</g>
				<path
					d="M0 440V404l70-4 40 18 30 22zM1600 440V384l-110-4-70 18-60 14-50 28z"
					fill="var(--black-mesa-front)"
				/>
			</svg>
		</>
	);
}
