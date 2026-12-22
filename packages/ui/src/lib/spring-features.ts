import { domMax } from "motion/react";

/**
 * The part of Motion that moves things (springs and layout animations), in a
 * file of its own so a component can load it late with `import()`.
 */
export const springFeatures = domMax;
