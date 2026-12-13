import { Painter } from "../pixel-painter";
import { glow, land, sky, smoke } from "./necesse-parts";

/**
 * The backdrop of the Necesse page: an original pixel-art settlement on the
 * coast, drawn from code on a grid of 400 by 110 texels and seen from above
 * at a tilt. A trading ship rides at anchor by the dock, and inside a log
 * palisade the settlers' houses with red, blue and green roofs stand round
 * the flag and the campfire, beside farm plots, an orchard and a torch-lit
 * mine in the hill. Colours are CSS variables (`--necesse-*` in
 * themes/necesse.css): a bright summer day, and a blue night when the
 * windows, torches and fire glow.
 */

function paths(draw: (paint: Painter) => void) {
	const paint = new Painter();
	draw(paint);
	return paint.layers();
}

const SKY = paths(sky);
const LAND = paths(land);
const GLOW = paths(glow);
const SMOKE = paths(smoke);

function Texels({ layers }: { layers: ReturnType<typeof paths> }) {
	return (
		<>
			{layers.map(({ colour, d, key }) => (
				<path d={d} fill={`var(--necesse-${colour})`} key={key} />
			))}
		</>
	);
}

export function NecesseScene() {
	return (
		<>
			{/* Sun or moon, clouds and stars, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				shapeRendering="crispEdges"
				viewBox="0 0 1600 440"
			>
				<g transform="scale(4)">
					<Texels layers={SKY} />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				shapeRendering="crispEdges"
				viewBox="0 0 1600 440"
			>
				{/* One texel is four units, the same in the sky and on the land. */}
				<g transform="scale(4)">
					<Texels layers={LAND} />
					<g className="game-pulse">
						<Texels layers={GLOW} />
					</g>
					<g className="game-drift game-hero-only">
						<Texels layers={SMOKE} />
					</g>
				</g>
			</svg>
		</>
	);
}
