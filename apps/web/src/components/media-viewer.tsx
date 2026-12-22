"use client";

/**
 * The one full-screen viewer for the pictures on this site (the panel
 * screens on the home and brand pages), built on ramka (@ramka/react).
 *
 * - <MediaViewer items> wraps the thumbnails of one gallery and renders the viewer.
 * - <MediaThumb item> is a thumbnail that opens its item in the enclosing viewer.
 *
 * An item can carry a light and a dark take (`src`, `darkSrc`): the thumbnail
 * shows the one for the page's theme, and the viewer opens that one too.
 * The look (tokens, controls, phone layout) lives in media-viewer.css.
 */

import { cn } from "@alchemy/ui/lib/utils";
// biome-ignore lint/performance/noNamespaceImport: ramka is built to be used as a namespace; its flat subpath still lets the bundler drop unused parts.
import * as Lightbox from "@ramka/react/lightbox";
import { ChevronLeft, ChevronRight, Minus, Plus, X } from "lucide-react";
import Image from "next/image";
import { useTheme } from "next-themes";
import { type ReactNode, useCallback, useRef, useState } from "react";

import { useOutsideClose } from "./outside-close";
import "./media-viewer.css";

export interface MediaItem {
	/** Real alt text of the picture. */
	alt: string;
	/** Real caption text, shown under the picture in the viewer. Never invented. */
	caption?: string;
	/** The take for the dark theme, when the picture has one. */
	darkSrc?: string;
	height: number;
	/** Unique within the gallery. */
	id: string;
	/** The picture (the light take when there is a dark one). */
	src: string;
	width: number;
}

const LABELS = {
	carousel: "carousel",
	close: "Close",
	next: "Next",
	previous: "Previous",
	slide: "slide",
	slides: "Pictures",
	thumbnails: "Thumbnails",
	viewer: "Image viewer",
	zoomIn: "Zoom in",
	zoomOut: "Zoom out",
} as const;

/** The row of thumbnails shows from this many items up (desktop only). */
const THUMBNAIL_MIN = 4;

function useDarkTheme() {
	const { resolvedTheme } = useTheme();
	return resolvedTheme === "dark";
}

function sourceOf(item: MediaItem, dark: boolean) {
	return dark && item.darkSrc ? item.darkSrc : item.src;
}

function MediaSlide({
	dark,
	index,
	item,
	total,
}: {
	dark: boolean;
	index: number;
	item: MediaItem;
	total: number;
}) {
	return (
		<Lightbox.Slide className="mv-slide">
			<Lightbox.Item
				aria-label={`${index + 1} of ${total}`}
				aria-roledescription={LABELS.slide}
				caption={item.caption || undefined}
				index={index}
				itemId={item.id}
			>
				<Lightbox.Zoom>
					<Lightbox.Media
						className="mv-media"
						height={item.height}
						width={item.width}
					>
						{/* The full file, not a resized copy: zoom needs every pixel. */}
						<Image
							alt={item.alt}
							draggable={false}
							height={item.height}
							loading="eager"
							src={sourceOf(item, dark)}
							unoptimized
							width={item.width}
						/>
					</Lightbox.Media>
				</Lightbox.Zoom>
			</Lightbox.Item>
		</Lightbox.Slide>
	);
}

/**
 * The viewer for one gallery. `onIndexChange` reports the item shown, so a
 * page can keep its own view in step; `onOpenChange` reports open and close.
 */
export function MediaViewer({
	children,
	items,
	onIndexChange,
	onOpenChange,
}: {
	children: ReactNode;
	items: readonly MediaItem[];
	onIndexChange?: (index: number) => void;
	onOpenChange?: (open: boolean) => void;
}) {
	const dark = useDarkTheme();
	const scope = useRef<HTMLDivElement>(null);
	const shown = useRef<string | null>(null);
	const [handle] = useState(() => Lightbox.createHandle());
	const outsideClose = useOutsideClose(handle);
	const many = items.length > 1;

	const onValueChange = useCallback(
		(value: string, details: { index: number }) => {
			shown.current = value;
			onIndexChange?.(details.index);
		},
		[onIndexChange]
	);

	// Focus goes back to the thumbnail that opened the viewer. When that one
	// has gone (the page moved on to the item shown last), it goes to the
	// thumbnail of the item shown last instead.
	const onOpenChangeComplete = useCallback((open: boolean) => {
		if (open) {
			return;
		}
		requestAnimationFrame(() => {
			const focused = document.activeElement;
			const id = shown.current;
			if ((focused && focused !== document.body) || !(id && scope.current)) {
				return;
			}
			const target = [
				...scope.current.querySelectorAll<HTMLElement>("[data-mv-item]"),
			].find(
				(el) =>
					el.dataset.mvItem === id &&
					el.getClientRects().length > 0 &&
					!el.closest("[inert]")
			);
			target?.focus();
		});
	}, []);

	if (items.length === 0) {
		return <>{children}</>;
	}

	return (
		<Lightbox.Root
			handle={handle}
			onOpenChange={onOpenChange}
			onOpenChangeComplete={onOpenChangeComplete}
			onValueChange={onValueChange}
			scrollTriggerIntoView={{ behavior: "instant", type: "onChange" }}
			viewTransition="snappy"
		>
			<div className="contents" ref={scope}>
				{children}
			</div>
			<Lightbox.Portal className="mv-portal">
				<Lightbox.Backdrop className="mv-backdrop" />
				<Lightbox.Content
					aria-label={LABELS.viewer}
					className="mv-content"
					data-many={many || undefined}
					{...outsideClose}
				>
					<div className="mv-top mv-chrome">
						<Lightbox.ZoomOut
							aria-label={LABELS.zoomOut}
							className="mv-control"
						>
							<Minus aria-hidden />
						</Lightbox.ZoomOut>
						<Lightbox.ZoomIn aria-label={LABELS.zoomIn} className="mv-control">
							<Plus aria-hidden />
						</Lightbox.ZoomIn>
						<Lightbox.Close aria-label={LABELS.close} className="mv-control">
							<X aria-hidden />
						</Lightbox.Close>
					</div>

					<Lightbox.Slides
						aria-label={LABELS.slides}
						aria-roledescription={LABELS.carousel}
						className="mv-slides"
					>
						{items.map((item, index) => (
							<MediaSlide
								dark={dark}
								index={index}
								item={item}
								key={item.id}
								total={items.length}
							/>
						))}
					</Lightbox.Slides>

					{many ? (
						<>
							<Lightbox.Previous
								aria-label={LABELS.previous}
								className="mv-control mv-nav mv-prev mv-chrome"
							>
								<ChevronLeft aria-hidden />
							</Lightbox.Previous>
							<Lightbox.Next
								aria-label={LABELS.next}
								className="mv-control mv-nav mv-next mv-chrome"
							>
								<ChevronRight aria-hidden />
							</Lightbox.Next>
						</>
					) : null}

					<div className="mv-bottom mv-chrome">
						<Lightbox.Caption className="mv-caption" />
						{many ? (
							<Lightbox.Counter className="mv-counter">
								{({ current, total }) => `${current} of ${total}`}
							</Lightbox.Counter>
						) : null}
						{items.length >= THUMBNAIL_MIN ? (
							<Lightbox.ThumbnailGroup
								aria-label={LABELS.thumbnails}
								className="mv-thumbs"
							>
								{items.map((item, index) => (
									<Lightbox.Thumbnail
										aria-label={`${item.caption || item.alt}, ${index + 1} of ${items.length}`}
										className="mv-thumb"
										index={index}
										key={item.id}
									>
										<Image
											alt=""
											draggable={false}
											height={item.height}
											sizes="160px"
											src={sourceOf(item, dark)}
											width={item.width}
										/>
									</Lightbox.Thumbnail>
								))}
							</Lightbox.ThumbnailGroup>
						) : null}
					</div>
				</Lightbox.Content>
			</Lightbox.Portal>
		</Lightbox.Root>
	);
}

/**
 * A thumbnail that opens its item in the enclosing MediaViewer. With a dark
 * take it renders both and lets the theme pick, so the server-rendered page
 * is right before the theme is known; the morph starts from the one shown.
 */
export function MediaThumb({
	className,
	imgClassName,
	item,
	sizes,
}: {
	className?: string;
	imgClassName?: string;
	item: MediaItem;
	/** The `sizes` of the thumbnail image, as for next/image. */
	sizes: string;
}) {
	const dark = useDarkTheme();
	const image = cn("block h-auto w-full", imgClassName);
	return (
		<Lightbox.Trigger
			className={cn("mv-trigger", className)}
			data-mv-item={item.id}
			itemId={item.id}
		>
			{({ imageRef }) => (
				<>
					<Image
						alt={item.alt}
						className={cn(image, item.darkSrc && "dark:hidden")}
						height={item.height}
						loading="lazy"
						ref={item.darkSrc && dark ? undefined : imageRef}
						sizes={sizes}
						src={item.src}
						width={item.width}
					/>
					{item.darkSrc ? (
						<Image
							alt={item.alt}
							className={cn(image, "hidden dark:block")}
							height={item.height}
							loading="lazy"
							ref={dark ? imageRef : undefined}
							sizes={sizes}
							src={item.darkSrc}
							width={item.width}
						/>
					) : null}
				</>
			)}
		</Lightbox.Trigger>
	);
}
