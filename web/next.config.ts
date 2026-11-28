import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The cinematic /orbit intro is the first page; the map lives at /map.
  async redirects() {
    return [{ source: "/", destination: "/orbit", permanent: false }];
  },
  // The /orbit intro is a static, no-build page in public/orbit/.
  async rewrites() {
    return [{ source: "/orbit", destination: "/orbit/index.html" }];
  },
};

export default nextConfig;
