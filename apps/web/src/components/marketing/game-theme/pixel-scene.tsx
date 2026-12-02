import { cn } from "@alchemy/ui/lib/utils";

import { forest } from "./pixel-forest";
import { ocean } from "./pixel-ocean";
import { HEIGHT, Painter, randomSource, T, WIDTH } from "./pixel-painter";

/**
 * The block landscapes of the Minecraft pages, drawn from code: an original
 * scene made of square blocks, not artwork from the game. Colours are CSS
 * variables (`--px-*` in game-theme-games.css), so one drawing serves day and night.
 */

export type Biome = "forest" | "ocean";

const SCENES: Record<Biome, (paint: Painter) => void> = { forest, ocean };

function paths(draw: (paint: Painter) => void) {
	const paint = new Painter();
	draw(paint);
	return paint.layers();
}

const LANDS: Record<Biome, ReturnType<typeof paths>> = {
	forest: paths(SCENES.forest),
	ocean: paths(SCENES.ocean),
};

/** Sun (the moon at night), clouds, and stars that only show at night. */
const SKY = paths((paint) => {
	const random = randomSource(3);
	for (let index = 0; index < 70; index += 1) {
		paint.texels(
			0,
			"star",
			Math.floor(random() * WIDTH),
			Math.floor(random() * 46)
		);
	}
	paint.blocks(1, "sun-halo", 60, 2, 5, 5);
	paint.blocks(2, "sun", 61, 3, 3, 3);
	paint.texels(3, "sun-mark", 62 * T + 1, 3 * T + 2, 3, 2);
	paint.texels(3, "sun-mark", 61 * T + 2, 5 * T, 2, 2);
	const clouds = [
		{ col: 16, row: 5, width: 9 },
		{ col: 40, row: 9, width: 7 },
		{ col: 74, row: 7, width: 10 },
		{ col: 90, row: 3, width: 6 },
	];
	for (const { col, row, width } of clouds) {
		paint.blocks(4, "cloud", col, row, width, 1);
		paint.blocks(4, "cloud", col + 2, row - 1, width - 4, 1);
		paint.texels(4, "cloud-shade", col * T, row * T + 3, width * T, 1);
	}
});

function Layer({
	align,
	className,
	layers,
}: {
	align: "xMidYMax" | "xMidYMin";
	className?: string;
	layers: ReturnType<typeof paths>;
}) {
	return (
		<svg
			aria-hidden
			className={cn("pointer-events-none absolute inset-x-0 w-full", className)}
			preserveAspectRatio={`${align} slice`}
			shapeRendering="crispEdges"
			viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
		>
			{layers.map(({ colour, d, key }) => (
				<path d={d} fill={`var(--px-${colour})`} key={key} />
			))}
		</svg>
	);
}

/**
 * The backdrop of a Minecraft page's first screen: sky objects at the top and
 * the land along the bottom. Both layers share one scale, so a texel has the
 * same size in the sky as on the ground.
 */
export function PixelScene({ biome }: { biome: Biome }) {
	return (
		<>
			<Layer
				align="xMidYMin"
				className="game-scene-size game-sky-layer top-0 max-sm:opacity-70"
				layers={SKY}
			/>
			<Layer
				align="xMidYMax"
				className="game-scene-size bottom-0"
				layers={LANDS[biome]}
			/>
		</>
	);
}
