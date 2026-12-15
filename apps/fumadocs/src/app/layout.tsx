import { TAGLINE } from "@alchemy/shared/github";
import { RootProvider } from "fumadocs-ui/provider/next";

import "./global.css";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { GithubStarsProvider } from "@/components/site/github-link";
import { DOCS_INDEXABLE, DOCS_URL, METADATA_BASE } from "@/lib/docs-site";
import { getGithubStars } from "@/lib/github-stars";
import { DOCS_TITLE_TEMPLATE } from "@/lib/seo";
import { appName } from "@/lib/shared";

// The fonts of the main site, so a page of the docs reads as the same product.
const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

// The tab title and share card of the docs home say the site's headline too.
const TITLE = `${appName} Docs: ${TAGLINE}`;
const DESCRIPTION = `Documentation for ${appName}: ${TAGLINE.toLowerCase()} for Minecraft, TF2, CS2 and more, with servers that sleep when nobody is playing.`;

// Plausible counts only the production build of alchemy-docs.titan.tf: other
// stages and white-label deployments set a different docs URL.
const PLAUSIBLE_DOMAIN = "alchemy-docs.titan.tf";
const LOAD_PLAUSIBLE =
  process.env.NODE_ENV === "production" &&
  DOCS_URL === `https://${PLAUSIBLE_DOMAIN}`;

export const metadata: Metadata = {
  description: DESCRIPTION,
  metadataBase: METADATA_BASE,
  openGraph: {
    description: DESCRIPTION,
    siteName: `${appName} Docs`,
    title: TITLE,
    type: "website",
  },
  // Without the launch switch every page stays out of search results.
  ...(DOCS_INDEXABLE ? {} : { robots: { follow: false, index: false } }),
  title: { default: TITLE, template: DOCS_TITLE_TEMPLATE },
};

export const viewport: Viewport = {
  themeColor: [
    { color: "#ffffff", media: "(prefers-color-scheme: light)" },
    { color: "#000000", media: "(prefers-color-scheme: dark)" },
  ],
};

export default async function Layout({ children }: LayoutProps<"/">) {
  const githubStars = await getGithubStars();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {LOAD_PLAUSIBLE ? (
          <script
            data-domain={PLAUSIBLE_DOMAIN}
            defer
            src="https://data.amajor.ai/js/script.outbound-links.js"
          />
        ) : null}
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} flex min-h-screen flex-col font-sans antialiased`}
      >
        {/* Follows the device's light or dark setting, like the main site. */}
        <RootProvider
          theme={{ defaultTheme: "system", disableTransitionOnChange: true }}
        >
          <GithubStarsProvider stars={githubStars}>
            {children}
          </GithubStarsProvider>
        </RootProvider>
      </body>
    </html>
  );
}
