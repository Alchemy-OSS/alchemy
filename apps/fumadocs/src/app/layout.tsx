import { TAGLINE } from "@alchemy/shared/github";
import { RootProvider } from "fumadocs-ui/provider/next";

import "./global.css";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { GithubStarsProvider } from "@/components/site/github-link";
import { DOCS_INDEXABLE, METADATA_BASE } from "@/lib/docs-site";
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
      <body
        className={`${geistSans.variable} ${geistMono.variable} flex min-h-screen flex-col font-sans antialiased`}
      >
        {/* Dark by default, like the main site. */}
        <RootProvider
          theme={{ defaultTheme: "dark", disableTransitionOnChange: true }}
        >
          <GithubStarsProvider stars={githubStars}>
            {children}
          </GithubStarsProvider>
        </RootProvider>
      </body>
    </html>
  );
}
