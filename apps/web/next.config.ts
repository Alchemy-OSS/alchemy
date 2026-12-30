import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { varlockNextConfigPlugin } from "@varlock/nextjs-integration/plugin";
import type { NextConfig } from "next";

import { productionDocsUrlProblem } from "./src/lib/site";

const withVarlock = varlockNextConfigPlugin();

// v5 B8: a production build never ships docs links to localhost.
const docsProblem = productionDocsUrlProblem({
	ALLOW_LOCAL_DOCS_URL: process.env.ALLOW_LOCAL_DOCS_URL,
	NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
	NODE_ENV: process.env.NODE_ENV,
});
if (docsProblem) {
	throw new Error(docsProblem);
}

// Each build's id, served at /version.json so open tabs notice a deploy
// (src/lib/build-version.ts). The deployed commit when known, else a fresh
// id per build. Inlined at build time, so `next start` keeps the build's id.
const buildId = (() => {
	const commit = process.env.PLATFORM_RELEASE || process.env.GITHUB_SHA;
	if (commit) {
		return commit.slice(0, 12);
	}
	try {
		const head = execSync("git rev-parse --short=12 HEAD", {
			stdio: ["ignore", "pipe", "ignore"],
		})
			.toString()
			.trim();
		if (head) {
			return head;
		}
	} catch {
		// Not a git checkout (e.g. a release export): fall through.
	}
	return randomUUID().slice(0, 12);
})();

// #90: browser security headers on every page. Only this site may frame the
// panel; HTTPS is pinned for a year on this host only.
const securityHeaders = [
	{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
	{ key: "X-Frame-Options", value: "SAMEORIGIN" },
	{ key: "Strict-Transport-Security", value: "max-age=31536000" },
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
	// #98: version skew. Every chunk URL carries this build's id and Next
	// sends it with each navigation, so a tab from an older build does a full
	// page load instead of mixing two builds' files (that showed the error
	// screen on /deploy minutes after a release).
	deploymentId: buildId,
	env: { ALCHEMY_BUILD_ID: buildId },
	headers: async () => [
		{ headers: securityHeaders, source: "/:path*" },
		// #98: the page data Next fetches for links (requests with an `RSC`
		// header) came with `stale-while-revalidate` for a year, so Chrome reused
		// a copy from before a release. That copy names the old build's code and
		// broke the page ("reading 'call'"). The browser now asks the server
		// every time; an unchanged answer is still a quick 304.
		{
			has: [{ key: "rsc", type: "header" }],
			headers: [{ key: "Cache-Control", value: "private, no-cache" }],
			source: "/:path*",
		},
	],
	// #147: pictures go out as the files they are, like in the docs. Resizing
	// the 2560 x 1600 panel screens on request took the live container close to
	// its memory limit. The files are small already (50 to 210 KB).
	images: { unoptimized: true },
	poweredByHeader: false,
	reactCompiler: true,
	transpilePackages: ["shiki", "@alchemy/shared", "@alchemy/ui"],
	typedRoutes: true,
};

// #56: the styles come inside the page. As a file (35 KB) they shared a slow
// phone's connection with 730 KB of scripts, and the page stayed blank for
// more than 4 seconds until they had arrived.
// Added here and not in the object above (#130): the live image's build writes
// its own `experimental` key into that object (infra/titan-tf/platform.Dockerfile),
// and with two of them only the last one counts.
export default withVarlock({
	...nextConfig,
	experimental: { ...nextConfig.experimental, inlineCss: true },
});
