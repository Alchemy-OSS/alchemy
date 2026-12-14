import {
	Adobe,
	DwemerRuin,
	Lantern,
	MushroomTower,
	Parasol,
	Strider,
	Volcano,
} from "./tes3mp-parts";

/**
 * The backdrop of the TES3MP page: an original flat illustration of an ash
 * island in the east. A huge volcano fills the middle, its plume leaning in
 * the wind and a ring of glowing pylons round its foot; in front of it rises
 * a wizard's tower grown from one giant mushroom. Adobe houses and a silt
 * strider stand on the left, a brass ruin with a half-sunk gear and steam
 * on the right, and parasol fungi, ash rocks, a brass pipe and paper
 * lanterns fill the front. Colours are CSS variables (`--tes3mp-*` in
 * themes/tes3mp.css): an ash-yellow day, and a violet night under two moons.
 */

const STARS = Array.from({ length: 34 }, (_, index) => {
	const x = 620 + ((index * 131) % 960);
	const y = 10 + ((index * 59) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const ASH_FAR =
	"M0 304q160-30 300-20t260 10l0 30H0zM1200 300q200-30 400-16v40h-400z";
const ASH = "M0 330q240-28 480-10t480-4 640-14V350H0z";
const ROCKS =
	"M400 430q14-30 40-30t40 30zM470 432q10-20 26-20t24 20zM1040 430q20-34 50-34t44 34zM1180 434q10-18 26-18t22 18z";
const PLANTS =
	"M860 430l-8-30 12 22 2-34 6 32 10-26-4 36zM1440 432l-6-26 10 18 2-30 6 28 8-22-4 32zM140 432l-6-24 10 16 2-28 6 26 8-20-4 30z";

export function Tes3mpScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--tes3mp-star)" />
				<g fill="var(--tes3mp-ash-cloud)">
					<rect height="14" rx="7" width="420" x="640" y="196" />
					<rect height="12" rx="6" width="300" x="1160" y="150" />
					<rect height="18" rx="9" width="360" x="1180" y="214" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The hazy sun by day; the two moons by night. */}
				<circle cx="1260" cy="96" fill="var(--tes3mp-halo)" r="90" />
				<circle cx="1260" cy="96" fill="var(--tes3mp-moon)" r="40" />
				<circle cx="1360" cy="64" fill="var(--tes3mp-moon-small)" r="14" />

				<path d={ASH_FAR} fill="var(--tes3mp-ash-far)" />
				<Volcano />
				<DwemerRuin />
				<path d={ASH} fill="var(--tes3mp-ash)" />
				<Adobe />
				<Strider />
				<MushroomTower />
				<Parasol s={1} x={360} y={344} />
				<Parasol s={0.8} x={830} y={346} />
				<Parasol s={1.2} x={1520} y={352} />

				{/* The front: ash ground, a brass pipe, rocks, plants, lanterns. */}
				<path d="M0 346q400-10 800-4t800 4v94H0z" fill="var(--tes3mp-ground)" />
				<path
					d="M1600 392h-260q-20 0-20 20v28"
					fill="none"
					stroke="var(--tes3mp-brass)"
					strokeWidth="18"
				/>
				<path
					d="M1600 386h-260"
					stroke="var(--tes3mp-brass-light)"
					strokeWidth="4"
				/>
				<path
					d="M1450 380h12v24h-12zM1360 380h12v24h-12z"
					fill="var(--tes3mp-brass-dark)"
				/>
				<path d={ROCKS} fill="var(--tes3mp-rock)" />
				<path d={PLANTS} fill="var(--tes3mp-plant)" />
				<Lantern x={560} />
				<Lantern x={980} />
				<path d="M0 440v-10q800-10 1600 0v10z" fill="var(--tes3mp-front)" />
			</svg>
		</>
	);
}
