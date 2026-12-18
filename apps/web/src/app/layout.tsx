import { DEFAULT_BRAND } from "@alchemy/shared/branding";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { preconnect } from "react-dom";

import "../index.css";
import { TAGLINE } from "@alchemy/shared/github";

import { AccountNotices } from "@/components/account-notices";
import Header from "@/components/header";
import { JsonLd } from "@/components/json-ld";
import MobileBar from "@/components/mobile-bar";
import Providers from "@/components/providers";
import { BRAND, brandThemeStyle } from "@/lib/branding";
import { gameNamesSentence } from "@/lib/copy";
import { getGithubStars } from "@/lib/github-stars";
import { siteJsonLd } from "@/lib/seo/json-ld";
import { NO_INDEX, SITE_INDEXABLE, SITE_URL } from "@/lib/site";

const geistSans = Geist({
	subsets: ["latin"],
	variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
	subsets: ["latin"],
	variable: "--font-geist-mono",
});

const DESCRIPTION = `${TAGLINE}. Deploy ${gameNamesSentence()} servers that are never shared with other customers, sleep when nobody is playing and wake again when you want to play. Run everything from one panel in your browser.`;

const TITLE = `${BRAND.shortName}: ${TAGLINE}`;

const API_ORIGIN = process.env.NEXT_PUBLIC_SERVER_URL;

// Plausible counts only the production build of alchemy.titan.tf: other
// stages and white-label deployments set a different site URL.
const PLAUSIBLE_DOMAIN = "alchemy.titan.tf";
const LOAD_PLAUSIBLE =
	process.env.NODE_ENV === "production" &&
	SITE_URL === `https://${PLAUSIBLE_DOMAIN}`;

export const metadata: Metadata = {
	applicationName: BRAND.name,
	description: DESCRIPTION,
	// White-label: a brand favicon; unset keeps app/favicon.ico as before.
	...(BRAND.faviconUrl === DEFAULT_BRAND.faviconUrl
		? {}
		: { icons: { icon: BRAND.faviconUrl } }),
	// v5 H9: absolute canonical/OG URLs once NEXT_PUBLIC_SITE_URL is set.
	...(SITE_URL ? { metadataBase: new URL(SITE_URL) } : {}),
	openGraph: {
		description: DESCRIPTION,
		siteName: BRAND.name,
		title: TITLE,
		type: "website",
	},
	// Previews and unswitched deployments: every page is noindex (SITE_INDEXABLE).
	...(SITE_INDEXABLE ? {} : { robots: NO_INDEX }),
	title: {
		default: TITLE,
		template: `%s · ${BRAND.shortName}`,
	},
	twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
	themeColor: [
		{ color: "#ffffff", media: "(prefers-color-scheme: light)" },
		{ color: "#000000", media: "(prefers-color-scheme: dark)" },
	],
	// The page runs under the notch and the home bar, so the phone's bottom
	// bars can pad for the home bar (env(safe-area-inset-bottom) is 0
	// otherwise). globals.css keeps the content clear of the sides.
	viewportFit: "cover",
};

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const githubStars = await getGithubStars();
	// Open the connection to the API while the page's scripts download, so
	// the first API call does not wait for DNS and TLS (one round trip saved).
	// Credentialed, to match the `credentials: "include"` requests.
	if (API_ORIGIN) {
		preconnect(API_ORIGIN, { crossOrigin: "use-credentials" });
	}
	// data-scroll-behavior="smooth": Next turns the page's smooth scrolling
	// off while it moves to a new page, so a page change lands at the top
	// instead of racing smooth scrolls down the page (#63).
	return (
		<html
			data-scroll-behavior="smooth"
			lang="en"
			style={brandThemeStyle(BRAND)}
			suppressHydrationWarning
		>
			<head>
				{LOAD_PLAUSIBLE ? (
					<Script
						data-domain={PLAUSIBLE_DOMAIN}
						defer
						src="https://data.amajor.ai/js/script.outbound-links.js"
						strategy="afterInteractive"
					/>
				) : null}
			</head>
			<body
				className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}
			>
				<JsonLd data={siteJsonLd(SITE_URL)} />
				<Providers>
					<a
						className="sr-only rounded-md bg-foreground font-medium text-background text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
						href="#main"
					>
						Skip to content
					</a>
					{/* Phones have no header: the bottom bar takes its place and the
					    page leaves room for it (--mobile-bar-height, 0 from md up).
					    Inside the app a sidebar replaces the header from md up
					    (--app-sidebar-width). */}
					<div
						className="grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[1fr] pb-[var(--mobile-bar-height,0px)] md:grid-rows-[auto_1fr]"
						data-app-root=""
					>
						<Header githubStars={githubStars} />
						<main
							className="flex min-w-0 flex-col outline-none"
							id="main"
							tabIndex={-1}
						>
							<AccountNotices />
							{children}
						</main>
					</div>
					<MobileBar githubStars={githubStars} />
				</Providers>
			</body>
		</html>
	);
}
