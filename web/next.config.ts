import type { NextConfig } from "next";

// The app is the static /orbit page (public/orbit); old App Router routes land there too, keeping the project.
const nextConfig: NextConfig = {
  async redirects() {
    const to = (source: string, destination: string) => ({ source, destination, permanent: false });
    return [
      ...["/", "/map", "/queue", "/district"].map((s) => to(s, "/orbit")),
      to("/project/:id", "/orbit#detail/:id"),
      to("/inspect/:id", "/orbit#detail/:id"),
      to("/project/:path*", "/orbit"),
      to("/inspect/:path*", "/orbit"),
    ];
  },
  async rewrites() {
    return [{ source: "/orbit", destination: "/orbit/index.html" }];
  },
};

export default nextConfig;
