import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: { ignoreDuringBuilds: true },

  async headers() {
    return [
      {
        // A page and its RSC data share one URL (e.g. /login). The data
        // version must never be stored by the browser or Hostinger's CDN, or a
        // plain visit can be served the raw data text instead of the page.
        source: "/:path*",
        has: [{ type: "header", key: "rsc" }],
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
