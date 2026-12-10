import { isUpstreamBrand } from "@alchemy/shared/branding";
import { LICENSE_NAME, TAGLINE } from "@alchemy/shared/github";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowDownToLine, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BrandDonts } from "@/components/brand/brand-donts";
import { BrandSlime } from "@/components/brand/brand-slime";
import { ClearSpace, SmallSizes } from "@/components/brand/brand-space";
import { BrandColors, CopyValue } from "@/components/brand/copy-value";
import { SCREENS } from "@/components/marketing/panel-screens-data";
import { DISPLAY_H1, Section } from "@/components/marketing/section";
import {
	type MediaItem,
	MediaThumb,
	MediaViewer,
} from "@/components/media-viewer";
import { SiteFooter } from "@/components/site-footer";
import {
	BRAND_COLORS,
	BRAND_KIT_ASSETS,
	BRAND_KIT_AVATAR,
	BRAND_KIT_ZIP,
	BRAND_KIT_ZIP_BYTES,
	type BrandKitAsset,
	brandKitFile,
	formatFileSize,
} from "@/lib/brand-kit";
import { BRAND, brandSupportHref } from "@/lib/branding";
import { shortGameNamesSentence } from "@/lib/copy";
import { pageMetadata } from "@/lib/seo/metadata";
import { BRAND_SEO } from "@/lib/seo/pages";

export const metadata: Metadata = pageMetadata(BRAND_SEO);

/** Alchemy in a few lines, for anyone writing about it. */
const ABOUT = `Alchemy is open-source game server hosting for ${shortGameNamesSentence()}. Each server gets its own machine and sleeps when nobody plays, and you run it from one panel in your browser.`;

/** Pictures of the panel (`public/screens`), each in light and dark. */
const PICTURES = [
	["dashboard", "Servers"],
	["overview", "Overview"],
	["console", "Console"],
	["files", "Files"],
	["backups", "Backups"],
] as const;

/** The real descriptions of each screen, shared with the home page. */
const SCREEN_ALT = new Map<string, string>(
	SCREENS.map((screen) => [screen.id, screen.alt])
);

/** The same pictures for the viewer. */
const PICTURE_ITEMS: MediaItem[] = PICTURES.map(([file, label]) => ({
	alt: SCREEN_ALT.get(file) ?? label,
	caption: label,
	darkSrc: `/screens/${file}-dark.webp`,
	height: 1600,
	id: file,
	src: `/screens/${file}-light.webp`,
	width: 2560,
}));

const TYPE_WEIGHTS = [
	["font-normal", "Regular 400", "Headlines"],
	["font-medium", "Medium 500", "Buttons and labels"],
	["font-semibold", "SemiBold 600", "The name in the logo"],
] as const;

const LIGHT_TILE = "bg-[#f5f5f5] dark:bg-[#ededed]";
const DARK_TILE = "bg-[#0a0a0a]";

const PILL = cn(
	buttonVariants({ size: "xs", variant: "secondary" }),
	"rounded-full px-2.5"
);

const TEXT_LINK =
	"text-foreground underline underline-offset-4 transition-colors hover:text-muted-foreground";

const ZIP_SIZE = formatFileSize(BRAND_KIT_ZIP_BYTES);

/** One part of the page: its title and a few words on the left, the matter on the right. */
function Part({
	children,
	id,
	lead,
	title,
}: {
	children: React.ReactNode;
	id: string;
	lead: React.ReactNode;
	title: string;
}) {
	return (
		<Section className="pt-0 pb-16 sm:pt-0 sm:pb-24 lg:pb-28" id={id}>
			<div className="grid gap-x-6 gap-y-8 lg:grid-cols-12">
				<div className="lg:sticky lg:top-24 lg:col-span-3 lg:self-start">
					<h2 className="font-[450] text-2xl tracking-[-0.045em] sm:text-[32px] sm:leading-[1.1]">
						{title}
					</h2>
					<p className="mt-3 max-w-md text-muted-foreground lg:pr-6">{lead}</p>
				</div>
				<div className="min-w-0 lg:col-span-9">{children}</div>
			</div>
		</Section>
	);
}

/** Row under a tile: what it is, and the ways to take it. */
function TileCaption({
	children,
	title,
}: {
	children: React.ReactNode;
	title: string;
}) {
	return (
		<figcaption className="flex flex-col gap-2 px-1 pt-3 xl:flex-row xl:items-center xl:justify-between">
			<span className="font-medium text-sm">{title}</span>
			<span className="flex items-center gap-1">{children}</span>
		</figcaption>
	);
}

function AssetTile({ asset }: { asset: BrandKitAsset }) {
	const wide = asset.span === 6;
	const isIcon = asset.file.includes("icon");
	let width = "w-[36%]";
	if (wide) {
		width = "w-[58%]";
	} else if (isIcon) {
		width = "w-[42%]";
	}
	return (
		<figure className={wide ? "col-span-2 lg:col-span-6" : "lg:col-span-3"}>
			<div
				className={cn(
					"flex items-center justify-center rounded-2xl",
					wide ? "aspect-[2/1]" : "aspect-square",
					asset.tone === "dark" ? DARK_TILE : LIGHT_TILE
				)}
			>
				{/* biome-ignore lint/performance/noImgElement: the kit's own SVG file, shown as it downloads. */}
				<img
					alt=""
					className={cn("h-auto", width)}
					height={wide ? 58 : 64}
					src={brandKitFile(asset.file, "svg")}
					width={wide ? 261 : 64}
				/>
			</div>
			<TileCaption title={asset.title}>
				<a
					aria-label={`${asset.title}, SVG`}
					className={PILL}
					download
					href={brandKitFile(asset.file, "svg")}
				>
					SVG
				</a>
				<a
					aria-label={`${asset.title}, PNG`}
					className={PILL}
					download
					href={brandKitFile(asset.file, "png")}
				>
					PNG
				</a>
				<CopyValue
					className={cn(PILL, "px-1.5")}
					label={`Copy the SVG of ${asset.title}`}
					value={asset.svg}
				/>
			</TileCaption>
		</figure>
	);
}

export default function BrandPage() {
	// The kit is Alchemy's own: a white-label deployment has no such page.
	if (!isUpstreamBrand(BRAND)) {
		notFound();
	}
	return (
		<>
			<Section className="pb-16 sm:pb-24 lg:pb-28">
				<div className="grid items-end gap-x-6 gap-y-10 pt-6 sm:pt-10 lg:grid-cols-12">
					<div className="lg:col-span-5 lg:pb-6">
						<h1 className={DISPLAY_H1}>Brand kit</h1>
						<p className="mt-4 max-w-md text-base text-muted-foreground sm:text-lg">
							The Alchemy logo, its icons and the few rules that come with them.
							Take everything at once, or one file at a time.
						</p>
						<div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3">
							<a
								className={cn(buttonVariants(), "h-10 rounded-full px-4")}
								download
								href={BRAND_KIT_ZIP}
							>
								<ArrowDownToLine aria-hidden />
								Download the kit
							</a>
							<span className="text-muted-foreground text-sm">
								ZIP, {ZIP_SIZE}
							</span>
						</div>
					</div>
					<BrandSlime className="lg:col-span-7" />
				</div>
			</Section>

			<Part
				id="logo"
				lead="A slime with a bubble floating above it. It has two states, like the servers it stands for: awake, and asleep when nobody is playing. Use the logo with the name first, and the mark alone where space is tight."
				title="Logo"
			>
				<div className="grid grid-cols-2 gap-x-3 gap-y-8 lg:grid-cols-12">
					{BRAND_KIT_ASSETS.map((asset) => (
						<AssetTile asset={asset} key={asset.file} />
					))}
					<figure className="lg:col-span-3">
						<div
							className={cn(
								"flex aspect-square items-center justify-center rounded-2xl",
								LIGHT_TILE
							)}
						>
							<Image
								alt=""
								className="h-auto w-[52%] rounded-full"
								height={256}
								src={brandKitFile(BRAND_KIT_AVATAR.file, "png")}
								width={256}
							/>
						</div>
						<TileCaption title={BRAND_KIT_AVATAR.title}>
							<a
								aria-label={`${BRAND_KIT_AVATAR.title}, PNG`}
								className={PILL}
								download
								href={brandKitFile(BRAND_KIT_AVATAR.file, "png")}
							>
								PNG
							</a>
						</TileCaption>
					</figure>
					<a
						className="group flex aspect-square flex-col justify-between rounded-2xl bg-primary p-5 text-primary-foreground outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:col-span-3"
						download
						href={BRAND_KIT_ZIP}
					>
						<ArrowDownToLine
							aria-hidden
							className="size-6 transition-transform group-hover:translate-y-0.5"
						/>
						<span>
							<span className="block font-[450] text-xl tracking-[-0.03em] sm:text-2xl">
								Every file
							</span>
							<span className="mt-1 block text-sm opacity-70">
								ZIP, {ZIP_SIZE}
							</span>
						</span>
					</a>
				</div>
			</Part>

			<Part
				id="space"
				lead="Give the mark room to float, and keep it large enough for its eyes to stay open."
				title="Space and size"
			>
				<div className="grid gap-x-3 gap-y-8 sm:grid-cols-2">
					<figure>
						<div className="flex aspect-[4/3] items-center justify-center rounded-2xl bg-card">
							<ClearSpace className="w-[44%]" />
						</div>
						<figcaption className="px-1 pt-3 text-sm">
							<span className="font-medium">Clear space.</span>{" "}
							<span className="text-muted-foreground">
								One bubble on every side, free of text and other logos.
							</span>
						</figcaption>
					</figure>
					<figure>
						<div className="flex aspect-[4/3] items-center justify-center rounded-2xl bg-card">
							<SmallSizes />
						</div>
						<figcaption className="px-1 pt-3 text-sm">
							<span className="font-medium">Smallest size.</span>{" "}
							<span className="text-muted-foreground">
								16 pixels tall on a screen. Go no smaller.
							</span>
						</figcaption>
					</figure>
				</div>
			</Part>

			<Part
				id="misuse"
				lead="The mark is one shape in one colour. Leave it as it comes."
				title="Please don't"
			>
				<BrandDonts />
			</Part>

			<Part
				id="colour"
				lead="Black and white. The logo is never tinted; on the site, colour comes from the games."
				title="Colour"
			>
				<BrandColors colors={BRAND_COLORS} />
				<p className="mt-3 px-1 text-muted-foreground text-sm">
					Click a colour to copy it.
				</p>
			</Part>

			<Part
				id="type"
				lead={
					<>
						Everything is set in Geist, by Vercel. It is free to use under the
						SIL Open Font License.
					</>
				}
				title="Type"
			>
				<div className="rounded-2xl bg-card p-6 sm:p-10">
					<p className="font-normal text-[40px] leading-[1.02] tracking-[-0.055em] sm:text-[64px] lg:text-[80px]">
						{TAGLINE}
					</p>
					<ul className="mt-10 grid gap-x-6 gap-y-5 sm:mt-14 sm:grid-cols-3">
						{TYPE_WEIGHTS.map(([weight, name, use]) => (
							<li key={name}>
								<span
									className={cn("block text-2xl tracking-[-0.03em]", weight)}
								>
									{name}
								</span>
								<span className="mt-1 block text-muted-foreground text-sm">
									{use}
								</span>
							</li>
						))}
					</ul>
				</div>
				<p className="mt-3 px-1 text-sm">
					<a
						className={cn(TEXT_LINK, "inline-flex items-center gap-1")}
						href="https://vercel.com/font"
						rel="noopener"
						target="_blank"
					>
						Get Geist
						<ArrowUpRight aria-hidden className="size-3.5" />
					</a>
				</p>
			</Part>

			<Part
				id="words"
				lead="How to write the name, and a few lines you can lift when you write about us."
				title="Name and words"
			>
				<dl className="divide-y divide-background overflow-hidden rounded-2xl bg-card">
					<div className="grid gap-x-6 gap-y-1 p-5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-6">
						<dt className="text-muted-foreground text-sm sm:pt-1">Name</dt>
						<dd>
							<span className="font-[450] text-xl tracking-[-0.03em]">
								Alchemy
							</span>
							<span className="mt-1 block text-muted-foreground text-sm">
								One word with a capital A. Not ALCHEMY, and not Alchemy Game
								Cloud.
							</span>
						</dd>
					</div>
					<div className="grid gap-x-6 gap-y-1 p-5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-6">
						<dt className="text-muted-foreground text-sm sm:pt-1">
							In one line
						</dt>
						<dd className="flex items-start justify-between gap-4">
							<span className="font-[450] text-xl tracking-[-0.03em]">
								{TAGLINE}
							</span>
							<CopyValue
								className={cn(PILL, "shrink-0 px-1.5")}
								label="Copy the line"
								value={TAGLINE}
							/>
						</dd>
					</div>
					<div className="grid gap-x-6 gap-y-1 p-5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-6">
						<dt className="text-muted-foreground text-sm sm:pt-1">
							In a few lines
						</dt>
						<dd className="flex items-start justify-between gap-4">
							<span className="max-w-2xl">{ABOUT}</span>
							<CopyValue
								className={cn(PILL, "shrink-0 px-1.5")}
								label="Copy the lines"
								value={ABOUT}
							/>
						</dd>
					</div>
				</dl>
			</Part>

			<Part
				id="pictures"
				lead="The real panel, in light and dark. Each picture is 2560 by 1600 pixels."
				title="Pictures"
			>
				<MediaViewer items={PICTURE_ITEMS}>
					<div className="grid grid-cols-1 gap-x-3 gap-y-8 sm:grid-cols-6">
						{PICTURES.map(([file, label], index) => (
							<figure
								className={index < 2 ? "sm:col-span-3" : "sm:col-span-2"}
								key={file}
							>
								<MediaThumb
									className="rounded-2xl bg-card"
									item={PICTURE_ITEMS[index] as MediaItem}
									sizes="(min-width: 1024px) 36vw, (min-width: 640px) 50vw, 100vw"
								/>
								<TileCaption title={label}>
									<a
										aria-label={`${label}, light`}
										className={PILL}
										download={`alchemy-${file}-light.webp`}
										href={`/screens/${file}-light.webp`}
									>
										Light
									</a>
									<a
										aria-label={`${label}, dark`}
										className={PILL}
										download={`alchemy-${file}-dark.webp`}
										href={`/screens/${file}-dark.webp`}
									>
										Dark
									</a>
								</TileCaption>
							</figure>
						))}
					</div>
				</MediaViewer>
			</Part>

			<Part
				id="terms"
				lead={`The code is open source under ${LICENSE_NAME}. The name and the logo are not part of that license.`}
				title="Using the brand"
			>
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="rounded-2xl bg-card p-6 sm:p-8">
						<h3 className="font-[450] text-xl tracking-[-0.03em]">Go ahead</h3>
						<ul className="mt-4 space-y-2.5 text-muted-foreground">
							<li>Write about Alchemy, in an article, a video or a talk.</li>
							<li>Link to Alchemy with the logo.</li>
							<li>Show that your project works with Alchemy or runs on it.</li>
						</ul>
					</div>
					<div className="rounded-2xl bg-card p-6 sm:p-8">
						<h3 className="font-[450] text-xl tracking-[-0.03em]">
							Please don't
						</h3>
						<ul className="mt-4 space-y-2.5 text-muted-foreground">
							<li>Use the name or the logo as your own product's.</li>
							<li>
								Offer a fork to the public under our name. It needs its own name
								and logo.
							</li>
							<li>Suggest that we made, approved or sponsor your work.</li>
						</ul>
					</div>
				</div>
				<p className="mt-4 px-1 text-muted-foreground text-sm">
					Not sure, or need something that is not here?{" "}
					<Link className={TEXT_LINK} href={brandSupportHref(BRAND)}>
						Ask us
					</Link>
					.
				</p>
			</Part>

			<SiteFooter />
		</>
	);
}
