import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The /orbit intro is a static, no-build page in public/orbit/.
  async rewrites() {
    return [{ source: "/orbit", destination: "/orbit/index.html" }];
  },
};

export default nextConfig;
