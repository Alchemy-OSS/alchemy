import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

// #90: browser security headers on every page. Only this site may frame the
// docs; HTTPS is pinned for a year on this host only.
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // #147: pictures go out as the files they are. Next resized the 2560 x 1600
  // panel screens on each first request, many at once, and that filled the
  // live container's memory. The files are small already (50 to 210 KB).
  images: { unoptimized: true },
  async headers() {
    return [{ headers: securityHeaders, source: "/:path*" }];
  },
  // Generated tables (plans, ports, variables, locations) read the shared
  // catalog, and the tabs the shared UI package. Both ship TypeScript sources.
  transpilePackages: ["@alchemy/shared", "@alchemy/ui"],
  // The per-route endpoint pages (`/docs/api/explorer/<tag>/<route>`) became
  // one reference page per tag (`/docs/api/reference/<tag>`).
  async redirects() {
    return [
      {
        destination: "/docs/api/reference",
        permanent: true,
        source: "/docs/api/explorer",
      },
      {
        destination: "/docs/api/reference/:tag",
        permanent: true,
        source: "/docs/api/explorer/:tag/:route*",
      },
    ];
  },
};

export default withMDX(config);
