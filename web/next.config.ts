import type { NextConfig } from "next";

// The app is the static /orbit page (public/orbit); old App Router routes land there too.
const OLD_ROUTES = ["/map", "/queue", "/district", "/project/:path*", "/inspect/:path*"];

const nextConfig: NextConfig = {
  async redirects() {
    return ["/", ...OLD_ROUTES].map((source) => ({ source, destination: "/orbit", permanent: false }));
  },
  async rewrites() {
    return [{ source: "/orbit", destination: "/orbit/index.html" }];
  },
};

export default nextConfig;
