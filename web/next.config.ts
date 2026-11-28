import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The /orbit intro is a static, no-build page in public/orbit/.
  // The cinematic /orbit intro is the first page; the map lives at /map.
  async redirects() {
    return [{ source: "/", destination: "/orbit", permanent: false }];
  },
  async rewrites() {
    return [{ source: "/orbit", destination: "/orbit/index.html" }];
  },
};

export default nextConfig;
