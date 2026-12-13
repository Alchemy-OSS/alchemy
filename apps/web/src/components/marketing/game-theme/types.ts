import type { ReactNode } from "react";

export interface GameTheme {
	/** Class that makes the theme's display face available as a CSS variable. */
	fontClass: string;
	/** The illustrated backdrop of the first screen. */
	scene: () => ReactNode;
}
