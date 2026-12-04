import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  // Generated tables (plans, ports, variables, locations) read the shared
  // catalog, which ships TypeScript sources.
  transpilePackages: ["@alchemy/shared"],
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
