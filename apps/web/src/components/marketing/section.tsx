import { cn } from "@alchemy/ui/lib/utils";

/**
 * The side gutter: 16px on phones, 24px from sm. Header, content and footer
 * run close to the screen edges, the same as the docs site.
 */
const GUTTER = "px-4 sm:px-6";

/**
 * The page shell: content runs edge to edge with the gutter above and only
 * stops growing on very wide screens (1760px). Every marketing section
 * shares it, so their left edges line up.
 */
export const SHELL = `mx-auto w-full max-w-[1760px] ${GUTTER}`;

/**
 * The header and footer bars: the same gutter as SHELL but no width cap, so
 * they stay full width on very wide screens too (same as the docs site).
 */
export const BAR_SHELL = `w-full ${GUTTER}`;

/** Display type for page and section titles. */
export const DISPLAY_H1 =
	"font-normal text-[40px] leading-[1.02] tracking-[-0.055em] sm:text-[56px] lg:text-[64px]";
export const DISPLAY_H2 =
	"font-[450] text-[32px] leading-[1.04] tracking-[-0.055em] sm:text-[44px] lg:text-[56px]";

export function Section({
	id,
	className,
	children,
}: {
	id?: string;
	className?: string;
	children: React.ReactNode;
}) {
	return (
		<section
			className={cn(SHELL, "py-16 sm:py-24 lg:py-28", className)}
			id={id}
		>
			{children}
		</section>
	);
}

export function SectionHeading({
	title,
	description,
	align = "left",
	className,
	as: Heading = "h2",
}: {
	/** Heading element; "h1" when the heading is the page's title. */
	as?: "h1" | "h2";
	title: React.ReactNode;
	description?: React.ReactNode;
	align?: "left" | "center";
	className?: string;
}) {
	return (
		<div
			className={cn(
				"mb-10 max-w-4xl lg:mb-14",
				align === "center" && "mx-auto text-center",
				className
			)}
		>
			<Heading className={Heading === "h1" ? DISPLAY_H1 : DISPLAY_H2}>
				{title}
			</Heading>
			{description ? (
				<p
					className={cn(
						"mt-4 max-w-xl text-base text-muted-foreground sm:text-lg",
						align === "center" && "mx-auto"
					)}
				>
					{description}
				</p>
			) : null}
		</div>
	);
}

export interface PillarFeature {
	/** Docs page for the feature, or null when no docs site is configured. */
	href: string | null;
	label: string;
}

/**
 * One product pillar: a large title, a product visual, and a narrow rail
 * with one statement and a short list of features. `flip` mirrors the
 * layout so consecutive pillars alternate.
 */
export function Pillar({
	id,
	title,
	lead,
	rest,
	features,
	flip = false,
	children,
}: {
	id?: string;
	title: React.ReactNode;
	/** First clause of the statement, in full contrast. */
	lead: string;
	/** Remainder of the statement, muted. */
	rest: string;
	features: readonly PillarFeature[];
	flip?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Section id={id}>
			<h2
				className={cn(
					DISPLAY_H2,
					"max-w-[17ch]",
					flip && "lg:ml-[calc(100%/3+0.5rem)]"
				)}
			>
				{title}
			</h2>
			<div className="mt-10 grid items-end gap-x-6 gap-y-10 lg:mt-14 lg:grid-cols-12">
				<div
					className={cn(
						"min-w-0 lg:col-span-8",
						flip ? "lg:order-2 lg:col-start-5" : "lg:col-start-1"
					)}
				>
					{children}
				</div>
				<div
					className={cn(
						"lg:col-span-3 lg:pb-2",
						flip ? "lg:order-1 lg:col-start-1" : "lg:col-start-10"
					)}
				>
					<p className="max-w-sm text-xl leading-snug tracking-[-0.03em] lg:text-2xl">
						{lead} <span className="text-muted-foreground">{rest}</span>
					</p>
					<p className="mt-8 text-muted-foreground text-sm">Features</p>
					<ul className="mt-2 space-y-1.5 font-medium text-[15px]">
						{features.map((feature) => (
							<li key={feature.label}>
								{feature.href ? (
									<a
										className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:underline"
										href={feature.href}
									>
										{feature.label}
									</a>
								) : (
									feature.label
								)}
							</li>
						))}
					</ul>
				</div>
			</div>
		</Section>
	);
}
