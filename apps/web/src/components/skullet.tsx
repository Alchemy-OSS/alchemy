"use client";

// Every loading state in the web app is drawn by Skullet (skullet.lochie.me).
// It lays the real component out unseen and draws a bar for each line of text
// and a block for each picture or control in its place, so nothing moves when
// the content lands. A component drawn from sample data only sets that
// layout: the sample is never shown, never a fallback and never an empty
// state. A part inside it asks useIsSample() to skip its own fetches.

import { createContext, type ReactNode, useContext } from "react";
import { Skeleton, SkulletProvider } from "skullet/react";

/**
 * Spread on an element Skullet should draw as one solid block while it
 * loads, even when it holds children (a chart, a terminal, an editor). A
 * spread keeps the linter happy with the library's bare attribute name.
 */
export const SKULLET_BLOCK = { "skullet-block": "" } as const;

/** Spread on an element Skullet should draw nothing for while it loads. */
export const SKULLET_IGNORE = { "skullet-ignore": "" } as const;

/**
 * The look the hand-made skeletons had: the muted fill, the kit's medium
 * radius and a soft pulse. Both colours are the theme's own custom
 * properties, so the one set follows light and dark on <html> by itself.
 */
const THEME = {
	animation: "pulse",
	light: {
		base: "var(--muted)",
		highlight: "color-mix(in oklch, var(--foreground) 6%, var(--muted))",
	},
	radius: "var(--radius-md)",
	speed: "fast",
} as const;

/** Skullet's settings for the whole web app. */
export function SiteSkullet({ children }: { children: ReactNode }) {
	return (
		<SkulletProvider mode="light" theme={THEME}>
			{children}
		</SkulletProvider>
	);
}

const SampleContext = createContext(false);

/** True inside a skeleton drawn from sample data: fetch and load nothing. */
export function useIsSample(): boolean {
	return useContext(SampleContext);
}

/**
 * Skullet's skeleton over what `children` draws from `data`. While `data` is
 * empty it is measured from `sample`, which is never shown.
 */
export function SkeletonOf<T>({
	children,
	className,
	data,
	error,
	id,
	label,
	loading,
	sample,
}: {
	children: (value: T, isSample: boolean) => ReactNode;
	className?: string;
	data: T | null | undefined;
	/** Shown instead of the content when set. */
	error?: ReactNode;
	/** Remembers the shape under this key, so a second visit is exact. */
	id?: string;
	/** Read to screen readers while loading. */
	label: string;
	/** Shows the skeleton even over `data`. */
	loading?: boolean;
	sample: T;
}) {
	return (
		<Skeleton
			className={className}
			data={data}
			error={error}
			id={id}
			label={label}
			loading={loading}
			sample={sample}
		>
			{(value) => (
				<SampleContext.Provider value={value === sample}>
					{children(value, value === sample)}
				</SampleContext.Provider>
			)}
		</Skeleton>
	);
}

/**
 * One part whose own content is still coming and that can draw itself
 * without it (a form with empty fields, a chart frame): Skullet's skeleton
 * over it while `loading`. Inside a sample it is the part itself, which the
 * outer skeleton already measures.
 */
export function LoadingPart({
	children,
	className,
	id,
	label,
	loading,
}: {
	children: ReactNode;
	className?: string;
	id?: string;
	label: string;
	loading: boolean;
}) {
	const sample = useIsSample();
	if (sample) {
		return <div className={className}>{children}</div>;
	}
	return (
		<Skeleton className={className} id={id} label={label} loading={loading}>
			{children}
		</Skeleton>
	);
}
