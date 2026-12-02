/**
 * The Alchemy mark: a slime in the shape of an A, so it is the A of
 * "Alchemy" too. Two states that match the product: awake (open eyes) and
 * asleep (closed eyes), like a server that sleeps when nobody plays. One
 * filled path each, drawn with fill-rule="evenodd", so it takes any single
 * colour (currentColor in the site and the docs). The outline is one smooth
 * curve; the drawing spans x 6 to 58 and y 5 to 55, centred on (32, 30).
 *
 * Source: the generator in Designer's workspace (tools/alchemy_a_smooth.ts).
 * Keep the paths and the view box together.
 */
export const BRAND_MARK_VIEWBOX = "4 1 56 58";

/** Awake: the logo everywhere. */
export const BRAND_MARK_PATH =
	"M32 5C41 5 51.35 20.85 56.5 36C59.24 44.05 59 55 51 55L43 55C38.8 55 39 46 32 46C25 46 25.2 55 21 55L13 55C5 55 4.76 44.05 7.5 36C12.65 20.85 23 5 32 5ZM21.6 33A3.5 3.5 0 0 1 28.6 33V37.5A3.5 3.5 0 0 1 21.6 37.5ZM35.4 33A3.5 3.5 0 0 1 42.4 33V37.5A3.5 3.5 0 0 1 35.4 37.5Z";

/** Asleep: the same mark with its eyes closed, for a sleeping server. */
export const BRAND_MARK_ASLEEP_PATH =
	"M32 5C41 5 51.35 20.85 56.5 36C59.24 44.05 59 55 51 55L43 55C38.8 55 39 46 32 46C25 46 25.2 55 21 55L13 55C5 55 4.76 44.05 7.5 36C12.65 20.85 23 5 32 5ZM20.14 33.55A6.1 6.1 0 0 1 30.06 33.55A1.9 1.9 0 0 1 26.97 35.76A2.3000000000000003 2.3000000000000003 0 0 0 23.23 35.76A1.9 1.9 0 0 1 20.14 33.55ZM33.94 33.55A6.1 6.1 0 0 1 43.86 33.55A1.9 1.9 0 0 1 40.77 35.76A2.3000000000000003 2.3000000000000003 0 0 0 37.03 35.76A1.9 1.9 0 0 1 33.94 33.55Z";
